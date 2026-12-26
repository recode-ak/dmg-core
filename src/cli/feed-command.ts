import { Database } from 'bun:sqlite';
import { stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { type Logger, systemClock } from '../app/context';
import { FEED_SOURCE } from '../app/feed/presence';
import { ConsoleLogger } from '../app/logger/console-logger';
import { serviceUrl, targetOf } from '../app/remote/command-wire';
import { FeedEndpoint } from '../app/remote/feed-endpoint';
import { SqliteFeed } from '../app/sqlite/sqlite-feed';
import { isBusy } from '../app/sqlite/sqlite-file';
import type { CliResult } from './dmg-core-cli';
import { AppList } from './feed/app-list';

/** Разобранные аргументы `feed`. */
type FeedArgs = {
  readonly data: string;
  readonly port: number;
  readonly apps: string | undefined;
};

const FLAGS: ReadonlySet<string> = new Set(['--data', '--port', '--apps']);
const SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const;

/** Сколько остановка ждёт идущие запросы: недосланное тело держало бы вечно. */
const DRAIN_MS = 3000;

/** Отказ запуска: сообщение — пользователю, код 1. */
class FeedRefusal extends Error {}

/**
 * Команда `dmg-core feed --data <каталог> --port <порт> [--apps <адрес>]`: шина
 * событий процессом — `FeedEndpoint` и `/health` над `SqliteFeed` на
 * `127.0.0.1`. Пакет проекта не нужен.
 * @see docs/reference/transport-bus.md
 */
export class FeedCommand {
  private readonly logger: Logger;
  private readonly stopped: () => Promise<unknown>;

  constructor(
    private readonly cwd: string,
    spec: { logger?: Logger; stopped?: () => Promise<unknown> } = {},
  ) {
    this.logger = spec.logger ?? new ConsoleLogger();
    this.stopped = spec.stopped ?? signalled;
  }

  /** Отвечает, когда шина остановлена или не поднялась. */
  async run(argv: readonly string[]): Promise<CliResult> {
    try {
      await this.serve(parse(argv));
      return { ok: true, messages: [] };
    } catch (error) {
      if (!(error instanceof FeedRefusal)) throw error;
      return { ok: false, messages: [error.message] };
    }
  }

  private async serve({ data, port, apps }: FeedArgs): Promise<void> {
    const dir = resolve(this.cwd, data);
    // Сам не создаётся: опечатка в пути завела бы пустую шину.
    const found = await stat(dir).catch(() => undefined);
    if (!found?.isDirectory()) {
      throw new FeedRefusal(
        `feed: нет каталога ${data} — создай его или поправь --data`,
      );
    }
    const lock = takeLock(dir, data);
    let list: AppList | undefined;
    try {
      if (apps !== undefined) {
        list = new AppList({
          url: apps,
          copy: join(dir, 'apps.json'),
          logger: this.logger,
          clock: systemClock,
        });
        await list.start();
      }
      // После списка: льгота молчащим издателям идёт от конструктора.
      const file = join(dir, 'feed.db');
      const feed = await this.open(file, list);
      const server = listen(feed, this.logger, port);
      const stop = this.stopped();
      const url = `http://127.0.0.1:${server.port}`;
      this.logger.info(FEED_SOURCE, `Шина слушает ${url}`, { url, file });
      await stop;
      await drain(server);
      this.logger.info(FEED_SOURCE, 'Шина остановлена');
    } finally {
      list?.stop();
      lock.close();
    }
  }

  /** Негодный файл — отказ до начала приёма. */
  private async open(
    path: string,
    list: AppList | undefined,
  ): Promise<SqliteFeed> {
    const feed = new SqliteFeed({
      path,
      clock: systemClock,
      logger: this.logger,
      known: list && ((app) => list.has(app)),
    });
    try {
      await feed.state();
    } catch (error) {
      if (!isBusy(error)) throw unopened(error);
      throw new FeedRefusal(
        `feed: журнал ${path} занят другим процессом (идёт копия?) — дождись его и запусти снова`,
      );
    }
    return feed;
  }
}

/** Замок второй шины — отдельный файл: копию `feed.db` снаружи он не держит. */
function takeLock(dir: string, data: string): Database {
  let db: Database | undefined;
  try {
    db = new Database(join(dir, 'feed.lock'), { create: true });
    db.run('PRAGMA busy_timeout = 0');
    db.run('BEGIN EXCLUSIVE');
    return db;
  } catch (error) {
    db?.close();
    if (!isBusy(error)) throw unopened(error);
    throw new FeedRefusal(
      `feed: журнал в ${data} держит другая шина — останови её или назови другой каталог`,
    );
  }
}

function listen(feed: SqliteFeed, logger: Logger, port: number) {
  const endpoint = new FeedEndpoint({ feed, logger });
  try {
    return Bun.serve({
      hostname: '127.0.0.1',
      // Иначе на сбой Bun отвечает отладочной страницей с путями к коду.
      development: false,
      port,
      fetch: (request) =>
        targetOf(request).pathname === '/health'
          ? health(feed, request)
          : endpoint.handle(request),
    });
  } catch (error) {
    const { code } = error as { code?: unknown };
    if (code === 'EADDRINUSE') {
      throw new FeedRefusal(
        `feed: порт ${port} занят — останови того, кто на нём слушает, или назови другой --port`,
      );
    }
    if (code === 'EACCES') {
      throw new FeedRefusal(
        `feed: порт ${port} не открыть (EACCES) — назови другой --port`,
      );
    }
    throw error;
  }
}

/** 200 — журнал читается и пишется; в лог не пишет: спрашивают часто. */
async function health(feed: SqliteFeed, request: Request): Promise<Response> {
  if (request.method !== 'GET') {
    return new Response('только GET', {
      status: 405,
      headers: { allow: 'GET' },
    });
  }
  try {
    const { publishers, readers } = await feed.state();
    const dated = <T extends { at: number }>(row: T) => ({
      ...row,
      at: new Date(row.at).toISOString(),
    });
    return Response.json({
      ok: true,
      publishers: publishers.map(dated),
      readers: readers.map(dated),
    });
  } catch (error) {
    return Response.json(
      { ok: false, reason: messageOf(error) },
      { status: 503 },
    );
  }
}

/** Новых запросов нет, идущие дорабатывают не дольше `DRAIN_MS`. */
async function drain(server: ReturnType<typeof listen>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    server.stop(),
    new Promise((done) => {
      timer = setTimeout(done, DRAIN_MS);
    }),
  ]);
  clearTimeout(timer);
  await server.stop(true);
}

/** Первый сигнал; обработчики сняты — от второго процесс умирает как обычно. */
function signalled(): Promise<void> {
  return new Promise((done) => {
    const stop = () => {
      for (const signal of SIGNALS) process.off(signal, stop);
      done();
    };
    for (const signal of SIGNALS) process.on(signal, stop);
  });
}

function parse(argv: readonly string[]): FeedArgs {
  const given = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i] ?? '';
    if (!FLAGS.has(flag)) {
      const what = flag.startsWith('-')
        ? 'неизвестный флаг'
        : 'лишний аргумент';
      throw new FeedRefusal(`feed: ${what} ${flag}`);
    }
    if (given.has(flag)) throw new FeedRefusal(`feed: флаг ${flag} дважды`);
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) {
      throw new FeedRefusal(`feed: у ${flag} пустое значение`);
    }
    given.set(flag, value);
  }
  const data = given.get('--data');
  if (data === undefined) {
    throw new FeedRefusal('feed: не указан --data <каталог>');
  }
  const port = given.get('--port');
  if (port === undefined) {
    throw new FeedRefusal('feed: не указан --port <порт>');
  }
  if (!/^\d+$/.test(port) || Number(port) > 65535) {
    throw new FeedRefusal(`feed: --port — число от 0 до 65535, а не «${port}»`);
  }
  const apps = given.get('--apps');
  if (apps !== undefined) checkUrl(apps);
  return { data, port: Number(port), apps };
}

function checkUrl(url: string): void {
  try {
    serviceUrl('feed', url);
  } catch {
    throw new FeedRefusal(
      `feed: --apps — нужен адрес сервиса http(s), а не «${url}»`,
    );
  }
}

function unopened(error: unknown): FeedRefusal {
  return new FeedRefusal(`feed: журнал не открыть — ${messageOf(error)}`);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
