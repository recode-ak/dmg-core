import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { MemoryLogger } from '#core/testing/memory-logger';
import type { LogRecord } from '#core/testing/memory-logger.types';
import { useTempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import type { FeedBatch } from '../app/feed/feed.types';
import { HttpFeed } from '../app/feed/http-feed';
import { SqliteFeed } from '../app/sqlite/sqlite-feed';
import { FeedCommand } from './feed-command';

/** Запись на занятый диск бывает дольше срока клиента, 3 с. */
const PATIENT_MS = 25_000;

/** Лог, по которому ждут запуска. */
class StartLog extends MemoryLogger {
  private started: (url: string) => void = () => {};
  readonly url = new Promise<string>((resolve) => {
    this.started = resolve;
  });

  override info(
    source: string,
    message: string,
    meta?: LogRecord['meta'],
  ): void {
    super.info(source, message, meta);
    if (message.startsWith('Шина слушает ')) this.started(String(meta?.url));
  }
}

const batch = (n: number, app?: string): FeedBatch => ({
  run: 'run-1',
  events: [
    {
      from: 'магазин',
      envelope: {
        name: 'todo.task.created',
        payload: {},
        eventId: testUuid(n),
        occurredAt: Date.now(),
        aggregateId: testUuid(1),
        cause: { kind: 'request', requestId: `r-${n}` },
        correlationId: `c-${n}`,
      },
      to: app === undefined ? 'all' : { app },
    },
  ],
});

/**
 * Запрос, не трогающий файл: отвечен — запросы, посланные раньше по открытому
 * соединению, приняты. Соединение без байтов — ещё нет.
 */
const ping = async (url: string) => {
  await (await fetch(`${url}/ping`, { keepalive: false })).text();
};

/** Чужая запись держит файл; отпускание — возвращённой функцией. */
function occupy(path: string): () => void {
  const db = new Database(path, { create: true });
  db.run('BEGIN EXCLUSIVE');
  return () => {
    db.run('COMMIT');
    db.close();
  };
}

describe('dmg-core feed', () => {
  const dir = useTempDir('feed-command-');
  const data = () => dir().file('bus');
  const file = () => dir().file('bus', 'feed.db');
  const stops: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const stop of stops.splice(0)) await stop();
  });

  const good = ['--data', 'bus', '--port', '0'];

  /** Команда в процессе теста; сигнал — `stop`. */
  function launch(...argv: string[]) {
    const logger = new StartLog();
    let signal: () => void = () => {};
    const done = new FeedCommand(dir().path, {
      logger,
      stopped: () =>
        new Promise<void>((resolve) => {
          signal = resolve;
        }),
    }).run(argv);
    const stop = () => {
      signal();
      return done;
    };
    stops.push(stop);
    const url = Promise.race([
      logger.url,
      done.then((result) => {
        throw new Error(result.messages.join('\n'));
      }),
    ]);
    return { logger, done, stop, url };
  }

  const refusal = async (...argv: string[]) => {
    const command = new FeedCommand(dir().path, {
      logger: new MemoryLogger(),
      stopped: async () => {},
    });
    const result = await command.run(argv);
    expect(result.ok).toBe(false);
    return result.messages.join('\n');
  };
  const passes = async () => {
    const { url, stop } = launch(...good);
    await url;
    expect((await stop()).ok).toBe(true);
  };

  test.each([
    [[], 'feed: не указан --data <каталог>'],
    [['--port', '0'], 'feed: не указан --data <каталог>'],
    [['--data', 'bus'], 'feed: не указан --port <порт>'],
    [['--data', 'bus', '--port'], 'feed: у --port пустое значение'],
    [['--data', '', '--port', '0'], 'feed: у --data пустое значение'],
    [['--data', '--port', '0'], 'feed: у --data пустое значение'],
    [[...good, '--apps', ''], 'feed: у --apps пустое значение'],
    [
      ['--data', 'bus', '--port', '80a'],
      'feed: --port — число от 0 до 65535, а не «80a»',
    ],
    [
      ['--data', 'bus', '--port', '65536'],
      'feed: --port — число от 0 до 65535, а не «65536»',
    ],
    [
      ['--data', 'bus', '--port', '-1'],
      'feed: --port — число от 0 до 65535, а не «-1»',
    ],
    [[...good, 'bus2'], 'feed: лишний аргумент bus2'],
    [[...good, '--host', 'x'], 'feed: неизвестный флаг --host'],
    [[...good, '--port', '1'], 'feed: флаг --port дважды'],
    [
      [...good, '--apps', 'ftp://polis'],
      'feed: --apps — нужен адрес сервиса http(s), а не «ftp://polis»',
    ],
    [
      [...good, '--apps', 'polis'],
      'feed: --apps — нужен адрес сервиса http(s), а не «polis»',
    ],
    [
      [...good, '--apps', 'http://polis?a=1'],
      'feed: --apps — нужен адрес сервиса http(s), а не «http://polis?a=1»',
    ],
    [
      [...good, '--apps', 'http://polis#a'],
      'feed: --apps — нужен адрес сервиса http(s), а не «http://polis#a»',
    ],
  ] as const)('отказ по аргументам %j', async (argv, text) => {
    mkdirSync(data());
    expect(await refusal(...argv)).toBe(text);
    expect(existsSync(file())).toBe(false);
  });

  test('каталога нет или это файл — отказ, каталог не создаётся', async () => {
    const text = 'feed: нет каталога bus — создай его или поправь --data';
    expect(await refusal(...good)).toBe(text);
    expect(existsSync(data())).toBe(false);
    writeFileSync(data(), '');
    expect(await refusal(...good)).toBe(text);
  });

  test('порт 65535 разбор принимает', async () => {
    expect(await refusal('--data', 'bus', '--port', '65535')).toStartWith(
      'feed: нет каталога bus',
    );
  });

  test('вторая шина на том же каталоге — отказ, пока первая жива', async () => {
    mkdirSync(data());
    const first = launch(...good);
    await first.url;
    expect(await refusal(...good)).toBe(
      'feed: журнал в bus держит другая шина — останови её или назови другой каталог',
    );
    await first.stop();
    await passes();
  });

  test('порт занят — отказ, замок отпущен', async () => {
    mkdirSync(data());
    const busy = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => new Response(),
    });
    try {
      expect(await refusal('--data', 'bus', '--port', `${busy.port}`)).toBe(
        `feed: порт ${busy.port} занят — останови того, кто на нём слушает, или назови другой --port`,
      );
    } finally {
      await busy.stop(true);
    }
    await passes();
  });

  test('нет права на порт — отказ; прочее у сервера — дефект', async () => {
    mkdirSync(data());
    const fails = (code: string) =>
      spyOn(Bun, 'serve').mockImplementation(() => {
        throw Object.assign(new Error('нельзя'), { code });
      });
    let serve = fails('EACCES');
    try {
      expect(await refusal('--data', 'bus', '--port', '80')).toBe(
        'feed: порт 80 не открыть (EACCES) — назови другой --port',
      );
      serve.mockRestore();
      serve = fails('EPERM');
      const command = new FeedCommand(dir().path, {
        logger: new MemoryLogger(),
      });
      await expect(command.run(good)).rejects.toThrow('нельзя');
    } finally {
      serve.mockRestore();
    }
    await passes();
  });

  test.each([
    [
      'чужой',
      () => {
        const db = new Database(file(), { create: true });
        db.run('CREATE TABLE task (uuid TEXT)');
        db.close();
      },
      'файл другой базы',
    ],
    [
      'битый',
      () => writeFileSync(file(), 'не база '.repeat(100)),
      'file is not a database',
    ],
    [
      'новее',
      () => {
        const db = new Database(file(), { create: true });
        db.run('PRAGMA application_id = 1684891494');
        db.run('PRAGMA user_version = 3');
        db.close();
      },
      'формат 3 новее известного 2',
    ],
    ['не пишется', () => chmodSync(data(), 0o555), ''],
  ])('feed.db %s — отказ с причиной', async (_, spoil, reason) => {
    mkdirSync(data());
    spoil();
    try {
      const text = await refusal(...good);
      expect(text).toStartWith('feed: журнал не открыть — ');
      expect(text).toContain(reason);
    } finally {
      chmodSync(data(), 0o755);
    }
  });

  test('feed.db занят дольше срока — отказ говорит подождать', async () => {
    mkdirSync(data());
    await passes();
    const release = occupy(file());
    try {
      expect(await refusal(...good)).toBe(
        `feed: журнал ${file()} занят другим процессом (идёт копия?) — дождись его и запусти снова`,
      );
    } finally {
      release();
    }
    await passes();
  });

  test('запуск: адрес в первой записи, партия и чтение через HttpFeed', async () => {
    mkdirSync(data());
    const bus = launch(...good);
    const url = await bus.url;
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(bus.logger.records).toEqual([
      {
        level: 'info',
        source: 'feed',
        message: `Шина слушает ${url}`,
        meta: { url, file: file() },
      },
    ]);
    const feed = new HttpFeed({ url }, PATIENT_MS);
    expect(await feed.send('магазин', batch(10))).toEqual({ refused: [] });
    const page = await feed.from('магазин').read('школа', null);
    expect(page).toMatchObject({
      events: [{ envelope: { eventId: testUuid(10) } }],
    });
    expect(await bus.stop()).toEqual({ ok: true, messages: [] });
    expect(bus.logger.records.at(-1)).toEqual({
      level: 'info',
      source: 'feed',
      message: 'Шина остановлена',
    });
    await expect(fetch(url)).rejects.toThrow();
  });

  test('слушает только 127.0.0.1, без отладочных страниц', async () => {
    mkdirSync(data());
    const serve = spyOn(Bun, 'serve');
    try {
      const bus = launch(...good);
      await bus.url;
      expect(serve.mock.calls[0]?.[0]).toMatchObject({
        hostname: '127.0.0.1',
        development: false,
      });
    } finally {
      serve.mockRestore();
    }
  });

  test.each([
    ['без Host, HTTP/1.0', 'HTTP/1.0'],
    ['пробел в Host', 'HTTP/1.1\r\nhost: a b'],
    ['Host — не адрес', 'HTTP/1.1\r\nhost: :::'],
  ])('%s — ответ как обычно', async (_, tail) => {
    mkdirSync(data());
    const url = await launch(...good).url;
    const ask = async (path: string) => {
      const closed = Promise.withResolvers<void>();
      let answer = '';
      const socket = await Bun.connect({
        hostname: '127.0.0.1',
        port: Number(new URL(url).port),
        socket: {
          data: (_, chunk) => {
            answer += chunk.toString();
          },
          close: () => closed.resolve(),
        },
      });
      socket.write(
        `GET ${path} ${tail}\r\ndmg-app: x\r\nconnection: close\r\n\r\n`,
      );
      await closed.promise;
      return answer;
    };
    expect(await ask('/health')).toContain('"ok":true');
    expect(await ask('/events')).toEndWith('издатель не назван');
  });

  test('/health: кто писал и читал; 503 при испорченном журнале; не GET — 405', async () => {
    mkdirSync(data());
    const bus = launch(...good);
    const url = await bus.url;
    const feed = new HttpFeed({ url }, PATIENT_MS);
    await feed.send('магазин', batch(10));
    await feed.send('склад', { run: 'run-2', events: [], bye: true });
    await feed.from('магазин').read('школа', null);
    const health = () => fetch(`${url}/health`);
    const fine = await health();
    expect(fine.status).toBe(200);
    const iso = expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    expect(await fine.json()).toEqual({
      ok: true,
      publishers: [
        { name: 'магазин', at: iso },
        { name: 'склад', at: iso, absent: 'stopped' },
      ],
      readers: [{ name: 'школа', at: iso }],
    });
    const post = await fetch(`${url}/health`, { method: 'POST' });
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET');
    expect(await post.text()).toBe('только GET');
    const db = new Database(file());
    db.run('DROP TABLE readers');
    db.close();
    const logged = bus.logger.records.length;
    const broken = await health();
    expect(broken.status).toBe(503);
    expect(await broken.json()).toEqual({
      ok: false,
      reason: expect.stringContaining('no such table: readers'),
    });
    expect(bus.logger.records.length).toBe(logged);
  });

  test('остановка: идущий запрос отвечен', async () => {
    mkdirSync(data());
    const bus = launch(...good);
    const url = await bus.url;
    const release = occupy(file());
    const arrived = Promise.withResolvers<void>();
    // Срок остановки, 3 с, не кончается: ждём ответа, а не успеваем к сроку.
    const real = globalThis.setTimeout;
    using _ = spyOn(globalThis, 'setTimeout').mockImplementation(((
      done: () => void,
      ms?: number,
    ) => real(done, ms === 3000 ? 3_600_000 : ms)) as typeof setTimeout);
    const write = SqliteFeed.prototype.send;
    const send = spyOn(SqliteFeed.prototype, 'send').mockImplementation(
      function (this: SqliteFeed, ...args) {
        arrived.resolve();
        return write.apply(this, args);
      },
    );
    try {
      const sent = new HttpFeed({ url }, PATIENT_MS).send('магазин', batch(10));
      await arrived.promise;
      const done = bus.stop();
      release();
      expect(await sent).toEqual({ refused: [] });
      expect((await done).ok).toBe(true);
    } finally {
      send.mockRestore();
    }
  });

  test('остановка: оборванное тело держит не дольше 3 с', async () => {
    mkdirSync(data());
    const bus = launch(...good);
    const url = await bus.url;
    const closed = Promise.withResolvers<void>();
    const socket = await Bun.connect({
      hostname: '127.0.0.1',
      port: Number(new URL(url).port),
      socket: { data() {}, close: () => closed.resolve() },
    });
    socket.write(
      'POST /events HTTP/1.1\r\nhost: x\r\ndmg-app: x\r\ncontent-length: 100\r\n\r\n{"r',
    );
    await ping(url);
    using set = spyOn(globalThis, 'setTimeout');
    const started = performance.now();
    expect((await bus.stop()).ok).toBe(true);
    const took = performance.now() - started;
    // Срок остановки заведён; по этому числу его растягивают соседние тесты.
    expect(set.mock.calls.map(([, ms]) => ms)).toContain(3000);
    expect(took).toBeGreaterThan(2900);
    // Без срока сервер рвёт соединение сам, секунд через 12.
    expect(took).toBeLessThan(9000);
    await closed.promise;
  }, 60_000);

  test('--apps: адресат из списка — тишина, вне его — warn', async () => {
    mkdirSync(data());
    const service = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () =>
        Response.json({
          ok: true,
          value: { apps: [{ name: 'школа', label: 'Школа' }] },
        }),
    });
    try {
      const bus = launch(...good, '--apps', `http://127.0.0.1:${service.port}`);
      const url = await bus.url;
      const feed = new HttpFeed({ url }, PATIENT_MS);
      await feed.send('магазин', batch(10, 'школа'));
      await feed.send('магазин', batch(11, 'бот'));
      expect(
        bus.logger.records.filter((r) => r.level === 'warn').map((r) => r.meta),
      ).toEqual([{ app: 'бот' }]);
      expect(await Bun.file(dir().file('bus', 'apps.json')).json()).toEqual([
        'школа',
      ]);
    } finally {
      await service.stop(true);
    }
  });
});
