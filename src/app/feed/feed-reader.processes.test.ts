// Издатель и приложение — настоящими процессами, шина — в процессе теста: их
// убивают `SIGKILL` и поднимают из копий. Обещания — § 6 формы R-135.
import { expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { MemoryLogger } from '#core/testing/memory-logger';
import { TempDir } from '#core/testing/temp-dir';
import { FeedEndpoint } from '../remote/feed-endpoint';
import { SqliteFeed } from '../sqlite/sqlite-feed';
import { Lock } from '../uow/lock';
import { FeedError } from './feed-error';
import { FEED_SILENT_MS } from './limits';

const PUBLISHER = `${import.meta.dir}/feed-publisher.process.test-kit.ts`;
const READER = `${import.meta.dir}/feed-reader.process.test-kit.ts`;
/** Минута читателя — за секунду. */
const FAST = 60;
/** Сроки отправителя — в десять раз быстрее; часы шины идут как обычно. */
const SENDER_FAST = 10;

const readText = (path: string) =>
  existsSync(path) ? readFileSync(path, 'utf8') : '';
const readLines = (path: string) => readText(path).split('\n').filter(Boolean);
const readJson = (path: string): unknown =>
  JSON.parse(readText(path) || 'null');

async function until(
  condition: () => boolean | Promise<boolean>,
  what: () => string,
) {
  const deadline = Date.now() + 25_000;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`не дождались: ${what()}`);
    await Bun.sleep(5);
  }
}

/** Каталоги и процессы одного случая: случаи идут рядом. */
class Bench {
  private readonly temp = TempDir.create('feed-reader-processes-');
  private readonly started: Bun.Subprocess[] = [];
  readonly board = this.temp.file('board');
  readonly reader = this.temp.file('reader');
  readonly copy = this.temp.file('copy');

  private server: ReturnType<typeof Bun.serve> | undefined;
  private busPort = 0;
  /** На сколько часы шины впереди настоящих. */
  private ahead = 0;
  /** Во сколько раз сроки отправителя короче настоящих. */
  pace = SENDER_FAST;
  /** Шина, отвечающая сейчас. */
  private feed: SqliteFeed | undefined;
  readonly busDir = this.temp.file('bus');

  /** Шина в процессе теста, над `busDir`: поднятая заново — тот же адрес. */
  listen(): void {
    const feed = new SqliteFeed({
      path: `${this.busDir}/feed.db`,
      clock: () => Date.now() + this.ahead,
      logger: new MemoryLogger(),
    });
    const endpoint = new FeedEndpoint({ feed, logger: new MemoryLogger() });
    this.feed = feed;
    this.server = Bun.serve({
      hostname: '127.0.0.1',
      port: this.busPort,
      fetch: endpoint.handle,
    });
    this.busPort = this.server.port ?? 0;
  }

  async unplug(): Promise<void> {
    await this.server?.stop(true);
  }

  /** Для шины срок молчания прошёл: задержка машины её не обманет. */
  silence(): void {
    this.ahead += FEED_SILENT_MS + 1;
  }

  get busUrl(): string {
    if (this.server === undefined) this.listen();
    return `http://127.0.0.1:${this.busPort}`;
  }

  /** Страница издателя глазами стороннего; нет на связи — `undefined`. */
  private async seen() {
    try {
      return await this.feed?.from('board').read('наблюдатель', null);
    } catch (error) {
      if (error instanceof FeedError) return undefined;
      throw error;
    }
  }

  /** Издатель на связи; с `eventId` — событие уже в шине. */
  onBus(eventId?: string): Promise<void> {
    return until(
      async () => {
        const page = await this.seen();
        if (page?.kind !== 'page') return false;
        return (
          eventId === undefined ||
          page.events.some(
            (e) => (e.envelope as { eventId: string }).eventId === eventId,
          )
        );
      },
      () => `в шине: ${eventId ?? 'издатель'}`,
    );
  }

  spawn(command: string[]) {
    const child = Bun.spawn(['bun', ...command], {
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'inherit',
    });
    this.started.push(child);
    return child;
  }

  /** Добивает и остановленных `SIGSTOP`; каталог — после: в нём ещё пишут. */
  async [Symbol.asyncDispose]() {
    for (const child of this.started) child.kill('SIGKILL');
    await Promise.all(this.started.map((child) => child.exited));
    await this.unplug();
    this.temp.dispose();
  }
}

/** Рядом идут не больше четырёх случаев: сроки этапов здесь — секунда. */
const lanes = Array.from({ length: 4 }, () => new Lock());
let next = 0;
function scenario(name: string, body: (at: Bench) => Promise<void>) {
  const lane = lanes[next++ % lanes.length] as Lock;
  test.concurrent(
    name,
    () =>
      lane.run(async () => {
        await using at = new Bench();
        await body(at);
      }),
    60_000,
  );
}

/** Штатная остановка: stdin закрыт. */
async function stop(child: ReturnType<Bench['spawn']>) {
  child.stdin.end();
  return child.exited;
}

async function startPublisher(at: Bench, port = 0) {
  mkdirSync(at.board, { recursive: true });
  const busUrl = at.busUrl;
  const child = at.spawn([
    PUBLISHER,
    at.board,
    busUrl,
    String(at.pace),
    String(port),
  ]);
  const { value } = await child.stdout.getReader().read();
  const bound = Number(new TextDecoder().decode(value));
  const url = `http://127.0.0.1:${bound}`;
  const call = (path: string, body?: object) =>
    fetch(`${url}${path}`, {
      keepalive: false,
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
  await at.onBus();
  return {
    url,
    port: bound,
    child,
    /** Запись; кончается, когда событие в шине. */
    async write(title: string): Promise<string> {
      const response = await call('/write', { title });
      const { eventId } = (await response.json()) as { eventId: string };
      await at.onBus(eventId);
      return eventId;
    },
    /** Запись, на которой издатель убивает себя. */
    async writeAndDie(title: string, die: 'before-outbox' | 'after-outbox') {
      await call('/write', { title, die }).catch(() => {});
      await child.exited;
      expect(child.signalCode).toBe('SIGKILL');
    },
    records: async () => (await (await call('/records')).json()) as string[],
    stop: () => stop(child),
    again: () => startPublisher(at, bound),
  };
}

type Publisher = Awaited<ReturnType<typeof startPublisher>>;

/** Приложение случая; журнал у всех запусков общий. */
function startApp(
  at: Bench,
  publisher: Publisher,
  { die, speed = FAST }: { die?: string; speed?: number } = {},
) {
  const dir = at.reader;
  mkdirSync(dir, { recursive: true });
  const journal = () => readLines(`${dir}/journal.log`);
  const before = journal().length;
  const child = at.spawn([
    READER,
    dir,
    at.busUrl,
    publisher.url,
    String(speed),
    ...(die ? [die] : []),
  ]);
  const said = () => `запуск: ${journal().slice(before).join(' ')}`;
  /** Сколько раз строка была после `from`-й строки этого запуска. */
  const count = (line: string, from = 0) =>
    journal()
      .slice(before + from)
      .filter((l) => l === line).length;
  const wait = (line: string, times = 1, from = 0) =>
    until(
      () => count(line, from) >= times,
      () => `${line} ×${times}; ${said()}`,
    );
  return {
    child,
    said,
    count,
    wait,
    /** Место сохранено, первая сверка прошла. */
    async ready() {
      // Без места запись прошла бы мимо: первое подключение — с конца журнала.
      await until(
        () => bookmarked(dir) !== undefined,
        () => `место в журнале; ${said()}`,
      );
      await wait('resync-ok');
    },
    /** Подписчик `b` — последний шаг события. */
    delivered: (title: string) => wait(`b:${title}`),
    /** Конец журнала запуска — отсюда считать новое. */
    now: () => journal().length - before,
    /** Шаги события за все запуски. */
    steps: (title: string) => journal().filter((l) => l.endsWith(`:${title}`)),
    journal,
    async died() {
      await until(() => child.signalCode !== null, said);
      expect(child.signalCode).toBe('SIGKILL');
    },
    async kill() {
      child.kill('SIGKILL');
      await child.exited;
    },
    stop: () => stop(child),
  };
}

/** Своё приложения совпало с записями издателя. */
async function converged(appDir: string, publisher: Publisher) {
  const cards = (readJson(`${appDir}/cards.json`) ?? []) as string[];
  expect(cards.toSorted()).toEqual((await publisher.records()).toSorted());
}

const bookmarked = (appDir: string): unknown =>
  (readJson(`${appDir}/feed/board.json`) as { cursor?: unknown } | null)
    ?.cursor;

const ONCE = ['first:X', 'second:X', 'wide:X', 'a:X', 'b:X'];

/** Издатель и приложение, уже подключённое к нему. */
async function connected(at: Bench) {
  const publisher = await startPublisher(at);
  const app = startApp(at, publisher);
  await app.ready();
  return { publisher, app };
}

scenario(
  'настоящие сроки: всё доходит меньше чем за 5 с; stdin закрыт — код 0',
  async (at) => {
    at.pace = 1;
    const publisher = await startPublisher(at);
    const app = startApp(at, publisher, { speed: 1 });
    await app.ready();

    const written = Date.now();
    const eventId = await publisher.write('X');
    await app.delivered('X');

    expect(Date.now() - written).toBeLessThan(5000);
    expect(app.steps('X')).toEqual(ONCE);
    await converged(at.reader, publisher);
    expect(await app.stop()).toBe(0);
    expect(bookmarked(at.reader)).toEqual({ seq: 1, eventId });
  },
);

scenario(
  'издатель убит между записью и исходящими: сверка по возвращении',
  async (at) => {
    const { publisher, app } = await connected(at);

    const from = app.now();
    await publisher.writeAndDie('X', 'before-outbox');
    await until(
      () => {
        // Отметка, посланная до смерти, могла дойти уже после: ещё раз.
        at.silence();
        return app.count('log:warn', from) > 0;
      },
      () => `приложение видит пропажу; ${app.said()}`,
    );
    // Лежащий издатель сверке не ответит: успех после этого места — новый.
    const back = app.now();
    const again = await publisher.again();
    await app.wait('resync-ok', 1, back);

    expect(app.steps('X')).toEqual([]);
    await converged(at.reader, again);
  },
);

scenario(
  'издатель убит между исходящими и своей шиной: приложение узнаёт',
  async (at) => {
    const { publisher, app } = await connected(at);

    await publisher.writeAndDie('X', 'after-outbox');
    const again = await publisher.again();
    await app.delivered('X');
    await again.write('дальше');
    await app.delivered('дальше');

    expect(readLines(`${at.board}/own.log`)).toEqual(['дальше']);
    expect(app.steps('X')).toEqual(ONCE);
    await converged(at.reader, again);
  },
);

/** Приложение убито в точке `die` на событии X и запущено снова. */
async function killedAt(at: Bench, die: string) {
  const publisher = await startPublisher(at);
  const first = startApp(at, publisher, { die });
  await first.ready();
  await publisher.write('X');
  await first.died();

  const app = startApp(at, publisher);
  await app.delivered('X');
  await publisher.write('дальше');
  await app.delivered('дальше');
  await converged(at.reader, publisher);
  return app.steps('X');
}

scenario(
  'убит во второй реакции: первая не повторяется, остальное доходит',
  async (at) => {
    expect(await killedAt(at, 'second:X')).toEqual(ONCE);
  },
);

scenario(
  'убит после реакции, до отметки: она исполняется дважды',
  async (at) => {
    expect(await killedAt(at, 'mark:X')).toEqual(['first:X', ...ONCE]);
  },
);

scenario(
  'убит среди уведомлений: первый подписчик зовётся второй раз',
  async (at) => {
    expect(await killedAt(at, 'b:X')).toEqual([
      'first:X',
      'second:X',
      'wide:X',
      'a:X',
      'a:X',
      'b:X',
    ]);
  },
);

scenario(
  'рассылка дольше срока, затем падение: остаток не повторяется',
  async (at) => {
    const publisher = await startPublisher(at);
    const first = startApp(at, publisher, { die: 'hang:b:X' });
    await first.ready();
    const eventId = await publisher.write('X');
    await first.wait('log:error');
    // Закладка на событии — пропуск записан.
    await until(
      () => Bun.deepEquals(bookmarked(at.reader), { seq: 1, eventId }),
      () => 'закладка на X',
    );
    await first.kill();

    const app = startApp(at, publisher);
    await app.ready();
    await publisher.write('дальше');
    await app.delivered('дальше');

    expect(app.steps('X')).toEqual(ONCE);
    await converged(at.reader, publisher);
  },
);

scenario('убит во время сверки: после запуска она идёт снова', async (at) => {
  const publisher = await startPublisher(at);
  await publisher.write('X');
  await startApp(at, publisher, { die: 'resync' }).died();

  const app = startApp(at, publisher);
  await app.ready();

  expect(app.journal()).toEqual(['resync', 'resync', 'resync-ok']);
  await converged(at.reader, publisher);
});

scenario(
  'падение по кругу на этапе: после трёх запусков пропуск и сверка',
  async (at) => {
    const publisher = await startPublisher(at);
    const die = 'second:X';
    const first = startApp(at, publisher, { die });
    await first.ready();
    await publisher.write('X');
    await first.died();
    await startApp(at, publisher, { die }).died();
    await startApp(at, publisher, { die }).died();

    const app = startApp(at, publisher, { die });
    await app.delivered('X');
    await publisher.write('дальше');
    await app.delivered('дальше');
    // Сверка запуска и сверка после пропуска.
    await app.wait('resync-ok', 2);

    expect(app.count('log:error')).toBe(1);
    expect(app.steps('X')).toEqual(['first:X', 'wide:X', 'a:X', 'b:X']);
    await converged(at.reader, publisher);
  },
);

/** Приложение, прочитавшее `Y` и `Z`; в `copy` — каталог `from` до них. */
async function copied(at: Bench, from: string) {
  const seed = await startPublisher(at);
  // X — до приложения: вставший на начало журнала исполнил бы его.
  await seed.write('X');
  await seed.stop();
  cpSync(from, at.copy, { recursive: true });
  const publisher = await seed.again();
  const app = startApp(at, publisher);
  await app.ready();
  await publisher.write('Y');
  await publisher.write('Z');
  await app.delivered('Z');
  return { publisher, app };
}

/** Каталог `to` — как в копии. */
function restore(at: Bench, to: string) {
  rmSync(to, { recursive: true });
  cpSync(at.copy, to, { recursive: true });
}

scenario(
  'издатель из копии: новый запуск — сверка, новое доходит',
  async (at) => {
    const { publisher, app } = await copied(at, at.board);

    // Приложение замерло: пропажи издателя оно не видит, только новый запуск.
    app.child.kill('SIGSTOP');
    const from = app.now();
    await publisher.stop();
    restore(at, at.board);
    const restored = await publisher.again();
    app.child.kill('SIGCONT');
    await app.wait('resync-ok', 1, from);
    await restored.write('новое');
    await app.delivered('новое');

    expect(app.count('log:warn', from)).toBe(0);
    expect(app.steps('X')).toEqual([]);
    await converged(at.reader, restored);
  },
);

scenario('шина из копии: место потеряно, сверка, новое доходит', async (at) => {
  const { publisher, app } = await copied(at, at.busDir);

  app.child.kill('SIGSTOP');
  const from = app.now();
  await at.unplug();
  restore(at, at.busDir);
  at.listen();
  await at.onBus();
  app.child.kill('SIGCONT');
  await app.wait('log:warn', 1, from);
  await app.wait('resync-ok', 1, from);
  await publisher.write('новое');
  await app.delivered('новое');

  expect(app.steps('X')).toEqual([]);
  await converged(at.reader, publisher);
});

scenario(
  'читатель из копии: событие после копии исполняется заново',
  async (at) => {
    const publisher = await startPublisher(at);
    const first = startApp(at, publisher);
    await first.ready();
    await publisher.write('X');
    await first.delivered('X');
    await first.stop();
    cpSync(at.reader, at.copy, { recursive: true });
    // Журнал — свидетель всех запусков, из копии он не поднимается.
    rmSync(`${at.copy}/journal.log`);
    const second = startApp(at, publisher);
    await publisher.write('Y');
    await second.delivered('Y');
    await second.stop();
    cpSync(at.copy, at.reader, { recursive: true });

    const app = startApp(at, publisher);
    await app.delivered('Y');
    await app.ready();
    await publisher.write('новое');
    await app.delivered('новое');

    expect(app.steps('X')).toEqual(ONCE);
    expect(app.steps('Y').filter((l) => l === 'first:Y')).toHaveLength(2);
    await converged(at.reader, publisher);
  },
);

scenario('шина без feed.db: сверка, новое доходит', async (at) => {
  const { publisher, app } = await connected(at);
  await publisher.write('X');
  await app.delivered('X');

  app.child.kill('SIGSTOP');
  const from = app.now();
  // Запись, о которой приложение узнает только сверкой: шина её потеряла.
  await publisher.write('мимо шины');
  await at.unplug();
  rmSync(`${at.busDir}/feed.db`);
  at.listen();
  await at.onBus();
  app.child.kill('SIGCONT');
  await app.wait('log:warn', 1, from);
  await app.wait('resync-ok', 1, from);
  await publisher.write('новое');
  await app.delivered('новое');

  expect(app.steps('мимо шины')).toEqual([]);
  await converged(at.reader, publisher);
});

scenario(
  'копия без закладки: пропущенное — только сверкой, новое доходит',
  async (at) => {
    const { publisher, app: first } = await connected(at);
    await first.stop();
    await publisher.write('за перерыв');
    rmSync(`${at.reader}/feed/board.json`);

    const app = startApp(at, publisher);
    await app.ready();
    await publisher.write('новое');
    await app.delivered('новое');

    expect(app.steps('за перерыв')).toEqual([]);
    await converged(at.reader, publisher);
  },
);
