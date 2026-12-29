import { Database, SQLiteError } from 'bun:sqlite';
import { describe, expect, spyOn, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { feedContract } from '#core/testing/feed-contract';
import { MemoryLogger } from '#core/testing/memory-logger';
import { TempDir, useTempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import type { EventEnvelope } from '../events/event-envelope';
import type {
  Audience,
  FeedBatch,
  FeedCursor,
  FeedPage,
} from '../feed/feed.types';
import { FeedError } from '../feed/feed-error';
import {
  FEED_RETENTION_MS,
  FEED_SEEN_MS,
  FEED_SILENT_MS,
} from '../feed/limits';
import { SqliteFeed } from './sqlite-feed';
import { isBusy } from './sqlite-file';

const KILLED = join(import.meta.dir, 'sqlite-feed.kill.test-kit.ts');
const WRITER = join(import.meta.dir, 'feed-writer.test-kit.ts');
const FILE = 'feed.db';
const NOW = Date.UTC(2026, 11, 26);
const PUB = 'магазин';

feedContract({
  name: 'SqliteFeed',
  open: ({ dir, clock, logger }) => ({
    feed: new SqliteFeed({ path: dir.file(FILE), clock, logger }),
    busy: () => occupy(dir.file(FILE)),
  }),
}).describe();

/** Чужая запись держит файл; отпускание — возвращённой функцией. */
function occupy(path: string): () => void {
  const db = new Database(path, { create: true });
  db.run('BEGIN EXCLUSIVE');
  return () => {
    db.run('COMMIT');
    db.close();
  };
}

function sql(path: string, query: string): void {
  const db = new Database(path);
  db.run(query);
  db.close();
}

const envelope = (
  n: number,
  payload: object = {},
  name = 'todo.task.created',
): EventEnvelope => ({
  name,
  payload,
  eventId: testUuid(n),
  occurredAt: NOW,
  aggregateId: testUuid(1),
  cause: { kind: 'request', requestId: `r-${n}` },
  correlationId: `c-${n}`,
});

const batch = (
  events: readonly EventEnvelope[] = [],
  { run = 'run-1', to = 'all' as Audience, bye = false } = {},
): FeedBatch => ({
  run,
  events: events.map((e) => ({ from: PUB, envelope: e, to })),
  ...(bye && { bye: true as const }),
});

const ids = (page: FeedPage): string[] =>
  page.kind === 'page'
    ? page.events.map((e) => (e.envelope as EventEnvelope).eventId)
    : [page.kind];

describe('SqliteFeed — файл', () => {
  const dir = useTempDir('bus-');
  const file = () => dir().file('data', FILE);
  const clock = { now: NOW };
  const open = (logger = new MemoryLogger()) => {
    clock.now = NOW;
    return reopen(logger);
  };
  const reopen = (logger = new MemoryLogger()) =>
    new SqliteFeed({ path: file(), clock: () => clock.now, logger });
  const foreign = () =>
    `SqliteFeed: ${file()} — файл другой базы, шине нужен свой`;
  const read = (feed: SqliteFeed, publisher = PUB) =>
    feed.from(publisher).read('школа', null);

  test('конструктор диска не касается; каталог — при первом обращении', async () => {
    const feed = open();
    expect(existsSync(dir().file('data'))).toBe(false);
    await expect(read(feed)).rejects.toThrow('ещё не подключался к шине');
    expect(existsSync(file())).toBe(true);
  });

  test('файл прежнего формата (user_version 1) — отказ, и чтению, и записи', async () => {
    mkdirSync(dirname(file()), { recursive: true });
    sql(
      file(),
      'CREATE TABLE events (seq INTEGER PRIMARY KEY, event_id TEXT, name TEXT, at INTEGER, app TEXT, envelope TEXT)',
    );
    sql(file(), 'PRAGMA user_version = 1');
    const feed = open();
    await expect(feed.send(PUB, batch())).rejects.toThrow(foreign());
    await expect(read(feed)).rejects.toThrow(foreign());
  });

  test.each([0, 2, 3])(
    'база продукта с user_version %p — отказ, и она не тронута',
    async (version) => {
      mkdirSync(dirname(file()), { recursive: true });
      sql(file(), 'CREATE TABLE task (uuid TEXT)');
      sql(file(), `PRAGMA user_version = ${version}`);
      const before = readFileSync(file());
      await expect(open().send(PUB, batch())).rejects.toThrow(foreign());
      await expect(read(open())).rejects.toThrow(foreign());
      expect(readFileSync(file()).equals(before)).toBe(true);
    },
  );

  test('формат новее — отказ с версией', async () => {
    await open().send(PUB, batch());
    sql(file(), 'PRAGMA user_version = 3');
    await expect(open().send(PUB, batch())).rejects.toThrow(
      `SqliteFeed: ${file()} — формат 3 новее известного 2`,
    );
  });

  test('битый файл — отказ сразу; удалён — тот же экземпляр работает', async () => {
    const path = dir().file(FILE);
    writeFileSync(path, 'не база '.repeat(100));
    const feed = new SqliteFeed({
      path,
      clock: () => NOW,
      logger: new MemoryLogger(),
    });
    using slept = spyOn(Bun, 'sleep');
    using napped = spyOn(Bun, 'sleepSync');
    await expect(feed.send(PUB, batch())).rejects.toThrow();
    await expect(read(feed)).rejects.toThrow();
    // Занятый файл ждут паузами: ни одной — отказ сразу.
    expect(slept).not.toHaveBeenCalled();
    expect(napped).not.toHaveBeenCalled();
    rmSync(path);
    await feed.send(PUB, batch([envelope(10)]));
    expect(ids(await read(feed))).toEqual([testUuid(10)]);
  });

  test('новый экземпляр помнит запуск, отметку, прощание и запуски', async () => {
    const first = open();
    await first.send(PUB, batch([envelope(10)]));
    await first.send(PUB, batch([], { run: 'run-2' }));
    await first.send('склад', { run: 'run-9', events: [], bye: true });

    clock.now = NOW + 60 * 60_000;
    const logger = new MemoryLogger();
    const second = reopen(logger);
    const started = clock.now;
    clock.now = started + FEED_SILENT_MS;
    expect(await read(second)).toMatchObject({
      publisher: { run: 'run-2', mark: 2 },
    });
    await expect(read(second, 'склад')).rejects.toThrow('остановлен');
    clock.now += 1;
    await expect(read(second)).rejects.toThrow('молчит');
    // Прежний запуск узнан: текущим он не становится.
    await second.send(PUB, batch([envelope(11)]));
    expect(await read(second)).toMatchObject({
      publisher: { run: 'run-2', mark: 3 },
    });
    expect(logger.records.map((r) => r.message)).toEqual([
      `Издатель ${PUB}: отмечаются два отправителя`,
    ]);
  });

  test('сто чтений за минуту — файл тронут один раз', async () => {
    const feed = open();
    await feed.send(PUB, batch([envelope(10)]));
    // Счётчик изменений из заголовка файла: растёт с каждой пишущей фиксацией.
    const changes = () => readFileSync(file()).readUInt32BE(24);
    const before = changes();
    for (let i = 0; i < 100; i++) {
      clock.now = NOW + Math.floor((i * (FEED_SEEN_MS - 1)) / 99);
      // После 30 с издатель молчит: отказ присутствие пишет так же.
      await read(feed).catch(() => {});
    }
    expect(changes()).toBe(before + 1);
    clock.now = NOW + FEED_SEEN_MS;
    await read(feed).catch(() => {});
    expect(changes()).toBe(before + 2);
  });

  test('отказ чтению присутствие читателя записывает', async () => {
    const logger = new MemoryLogger();
    const feed = open(logger);
    await expect(read(feed)).rejects.toThrow('ещё не подключался');
    await reopen(logger).send(
      PUB,
      batch([envelope(10)], { to: { app: 'школа' } }),
    );
    expect(logger.records).toEqual([]);
  });

  test.each([
    ['пишет', 'BEGIN IMMEDIATE'],
    ['копирует', 'BEGIN; SELECT * FROM events'],
  ])(
    'другой процесс %s — чтение не ждёт, присутствие запишет следующее',
    async (_, lock) => {
      const logger = new MemoryLogger();
      const feed = open(logger);
      await feed.send(PUB, batch([envelope(10)]));
      const other = new Database(file());
      // Незаконченный запрос держит замок чтения, как `VACUUM INTO`.
      const [begin = '', select] = lock.split('; ');
      other.run(begin);
      if (select) other.query(select).all();
      using slept = spyOn(Bun, 'sleep');
      using napped = spyOn(Bun, 'sleepSync');
      expect(ids(await read(feed))).toEqual([testUuid(10)]);
      // И готовый файл открывается без замка на запись.
      expect(ids(await read(reopen(logger)))).toEqual([testUuid(10)]);
      expect(slept).not.toHaveBeenCalled();
      expect(napped).not.toHaveBeenCalled();
      // И внутри SQLite не ждут: такое ожидание держит весь процесс.
      // biome-ignore lint/complexity/useLiteralKeys: поле приватное, а соединение — его
      const db = feed['file']['open']();
      expect(db.query('PRAGMA busy_timeout').get()).toEqual({ timeout: 0 });
      other.run('COMMIT');
      other.close();
      const toReader = { to: { app: 'школа' } };
      await read(feed);
      await feed.send(PUB, batch([envelope(11)], toReader));
      expect(logger.records).toEqual([]);
    },
  );

  test('присутствие не записать не из-за замка — отказ чтения', async () => {
    const feed = open();
    await feed.send(PUB, batch());
    sql(
      file(),
      "CREATE TRIGGER boom BEFORE INSERT ON readers BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    await expect(read(feed)).rejects.toThrow('boom');
  });

  test('без таблиц, но с user_version — тоже чужой', async () => {
    mkdirSync(dirname(file()), { recursive: true });
    sql(file(), 'PRAGMA user_version = 1');
    await expect(open().send(PUB, batch())).rejects.toThrow(foreign());
  });

  test('после чистки слов прежнего события в файле нет', async () => {
    const feed = open();
    const secret = (n: number) => `Иванова-${n}-`.repeat(40);
    await feed.send(
      PUB,
      batch([1, 2, 3].map((n) => envelope(n + 10, { name: secret(n) }))),
    );
    const bytes = () => readFileSync(file());
    expect(bytes().includes('Иванова-1-')).toBe(true);
    clock.now += FEED_RETENTION_MS + 1;
    await feed.send(PUB, batch([envelope(20, { name: 'новое' })]));
    for (const n of [1, 2, 3]) {
      expect(bytes().includes(`Иванова-${n}-`)).toBe(false);
    }
    expect(bytes().includes('новое')).toBe(true);
  });

  test('сбой посреди партии — ни событий, ни отметки, ни предупреждений', async () => {
    const logger = new MemoryLogger();
    const feed = open(logger);
    await feed.send(PUB, batch([envelope(10)]));
    sql(
      file(),
      "CREATE TRIGGER boom BEFORE INSERT ON events WHEN new.name = 'boom' BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    const failing = batch([envelope(11), envelope(12, {}, 'boom')], {
      run: 'run-2',
      to: { app: 'бот' },
    });
    await expect(feed.send(PUB, failing)).rejects.toThrow('boom');
    expect(await read(feed)).toMatchObject({
      publisher: { run: 'run-1', mark: 1 },
    });
    expect(ids(await read(feed))).toEqual([testUuid(10)]);
    expect(logger.records).toEqual([]);
    // Неудавшаяся партия предупреждение не израсходовала.
    await feed.send(PUB, batch([envelope(13)], { to: { app: 'бот' } }));
    expect(logger.records.map((r) => r.message)).toEqual([
      'Приложение бот ещё не подключалось; проверьте имя',
    ]);
  });

  test('known: имя из списка — тишина, вне списка — раз', async () => {
    const logger = new MemoryLogger();
    const list = new Set(['склад']);
    const asked: string[] = [];
    clock.now = NOW;
    const feed = new SqliteFeed({
      path: file(),
      clock: () => clock.now,
      logger,
      known: (app) => {
        asked.push(app);
        return list.has(app);
      },
    });
    const to = (n: number, app: string) =>
      feed.send(PUB, batch([envelope(n)], { to: { app } }));
    await feed.send('школа', { run: 'run-9', events: [] });
    await read(feed, 'школа').catch(() => {});
    await feed.from('школа').read('касса', null);
    await to(10, 'склад');
    await to(11, 'бот');
    await to(12, 'бот');
    // Писавшего и читавшего шина знает сама.
    await to(13, 'школа');
    await to(14, 'касса');
    expect(asked).toEqual(['склад', 'бот', 'бот']);
    expect(logger.records.map((r) => r.meta)).toEqual([{ app: 'бот' }]);
    list.delete('склад');
    await to(15, 'склад');
    expect(logger.records.map((r) => r.meta)).toEqual([
      { app: 'бот' },
      { app: 'склад' },
    ]);
  });

  test('state пустого файла: оба списка пусты', async () => {
    expect(await open().state()).toEqual({ publishers: [], readers: [] });
  });

  test('state: кто писал и читал, по имени; отметку не трогает', async () => {
    const feed = open();
    await feed.send('склад', { run: 'run-9', events: [] });
    clock.now = NOW + FEED_SILENT_MS;
    await feed.send('касса', { run: 'run-8', events: [], bye: true });
    await feed.send(PUB, batch());
    await feed.from(PUB).read('школа', null);
    await feed.from(PUB).read('бот', null);
    clock.now += 1;
    const sent = NOW + FEED_SILENT_MS;
    const seen = {
      publishers: [
        { name: 'касса', at: sent, absent: 'stopped' },
        { name: PUB, at: sent },
        { name: 'склад', at: NOW, absent: 'silent' },
      ],
      readers: [
        { name: 'бот', at: sent },
        { name: 'школа', at: sent },
      ],
    } as const;
    expect(await feed.state()).toStrictEqual(seen);
    expect(await feed.state()).toStrictEqual(seen);
    expect(await read(feed)).toMatchObject({ publisher: { mark: 1 } });
  });

  test('state: занятый файл ждёт', async () => {
    const feed = open();
    await feed.send(PUB, batch());
    const release = occupy(file());
    const state = feed.state();
    release();
    expect((await state).publishers).toHaveLength(1);
  });

  test('state: писать некуда — исключение', async () => {
    const feed = open();
    await feed.send(PUB, batch());
    chmodSync(dirname(file()), 0o555);
    try {
      await expect(feed.state()).rejects.toThrow('readonly');
    } finally {
      chmodSync(dirname(file()), 0o755);
    }
  });

  test('запись между выборкой и концом журнала приходит следующей страницей', async () => {
    /** Вклинивает чужую запись после выборки, до чтения конца. */
    class Interleaved extends SqliteFeed {
      between: (() => void) | undefined;
      protected override select(
        db: Database,
        publisher: string,
        app: string,
        after: number,
      ) {
        const rows = super.select(db, publisher, app, after);
        this.between?.();
        this.between = undefined;
        return rows;
      }
    }
    const reader = new Interleaved({
      path: file(),
      clock: () => NOW,
      logger: new MemoryLogger(),
    });
    const writer = open();
    await writer.send(PUB, batch([envelope(10)]));
    let refused: unknown;
    reader.between = () => {
      // Одна попытка без ожидания: та же строка, что у партии шины.
      const other = new Database(file());
      try {
        other.run(
          'INSERT INTO events (event_id, publisher, name, at, app, envelope) VALUES (?, ?, ?, ?, ?, ?)',
          [
            testUuid(11),
            PUB,
            'todo.task.created',
            NOW,
            null,
            JSON.stringify(envelope(11)),
          ],
        );
      } catch (error) {
        // Прочее — поломка самого теста, а не занятый файл.
        if (!isBusy(error)) throw error;
        refused = error;
      } finally {
        other.close();
      }
    };
    const page = await reader.from(PUB).read('бот', null);
    if (page.kind !== 'page') throw new Error(page.kind);
    if (refused !== undefined) await writer.send(PUB, batch([envelope(11)]));
    const next = await reader.from(PUB).read('бот', page.next);
    expect([...ids(page), ...ids(next)]).toEqual([testUuid(10), testUuid(11)]);
  });

  test('убит посреди партии — ни события, ни отметки; та же партия потом принята целиком', async () => {
    await open().send(PUB, batch());
    const before = readFileSync(file());

    const writer = Bun.spawn([process.execPath, KILLED, file()], {
      stderr: 'inherit',
    });
    await writer.exited;
    expect(writer.signalCode).toBe('SIGKILL');
    // Без тронутого файла откат не проверен.
    expect(readFileSync(file()).equals(before)).toBe(false);

    const feed = new SqliteFeed({
      path: file(),
      clock: Date.now,
      logger: new MemoryLogger(),
    });
    const all = async () => {
      const found: string[] = [];
      let after: FeedCursor | null = null;
      for (;;) {
        const page: FeedPage = await feed.from(PUB).read('бот', after);
        if (page.kind !== 'page' || page.events.length === 0) return found;
        found.push(...ids(page));
        after = page.next;
      }
    };
    // Отметка издателя — прежняя.
    clock.now = NOW;
    expect(await read(reopen())).toMatchObject({
      publisher: { run: 'run-1', mark: 1 },
    });
    await feed.send(PUB, batch([]));
    expect(await all()).toEqual([]);
    const sent = [1, 2, 3, 4, 5].map((n) =>
      envelope(n + 30, { text: 'а'.repeat(125_000) }),
    );
    const again = batch(sent, { to: { app: 'бот' } });
    await feed.send(PUB, again);
    await feed.send(PUB, again);
    expect(await all()).toEqual(sent.map((e) => e.eventId));
  });
});

/** Отказ по занятому файлу или ещё не пришедшему издателю — `undefined`. */
function busy(error: unknown): undefined {
  if (error instanceof SQLiteError && error.code === 'SQLITE_BUSY') return;
  if (error instanceof FeedError && error.kind === 'unavailable') return;
  throw error;
}

describe('SqliteFeed — процессы', () => {
  test('три пишут, четвёртый читает: ни пропуска, ни повтора, ни перестановки', async () => {
    using dir = TempDir.create('bus-processes-');
    const path = dir.file(FILE);
    const count = 200;
    const writers = ['a', 'b', 'c'].map((name) =>
      Bun.spawn(['bun', WRITER, path, name, String(count)], {
        stdin: 'ignore',
        stdout: 'inherit',
        stderr: 'inherit',
      }),
    );
    const reader = new SqliteFeed({
      path,
      clock: Date.now,
      logger: new MemoryLogger(),
    });
    const seen: string[] = [];
    let cursor: FeedCursor | null = null;
    let writing = true;
    const finished = Promise.all(writers.map((w) => w.exited)).then((codes) => {
      writing = false;
      return codes;
    });
    /** Сторож чтения после конца писателей: отказам больше неоткуда. */
    let deadline: number | undefined;
    // Шина, что отдаёт одно и то же, не должна крутить тест вечно.
    while (seen.length <= count * 3) {
      // Писали ли ещё до этого чтения: пустая страница после конца — всё.
      const more = writing;
      // Не дождался замка — как читатель приложения, спросит снова.
      let refusal: unknown;
      const page: FeedPage | undefined = await reader
        .from(PUB)
        .read('бот', cursor)
        .catch((error: unknown) => {
          refusal = error;
          return busy(error);
        });
      if (page === undefined) {
        // Писатель упал — издателя можно ждать вечно.
        if (!more) {
          expect(await finished).toEqual([0, 0, 0]);
          deadline ??= performance.now() + 30_000;
          if (performance.now() > deadline) throw refusal;
        }
        await Bun.sleep(2);
        continue;
      }
      if (page.kind !== 'page') throw new Error(page.kind);
      seen.push(...ids(page));
      cursor = page.next;
      if (!more && page.events.length === 0) break;
      // Читатель опрашивает, а не держит файл без передышки.
      await Bun.sleep(2);
    }
    expect(await finished).toEqual([0, 0, 0]);
    expect(seen).toHaveLength(count * 3);
    expect(new Set(seen).size).toBe(count * 3);
    for (const name of ['a', 'b', 'c']) {
      const own = seen.filter((id) => id.startsWith(`${name}-`));
      expect(own).toEqual(
        Array.from({ length: count }, (_, i) => `${name}-${i}`),
      );
    }
  }, 60_000);
});
