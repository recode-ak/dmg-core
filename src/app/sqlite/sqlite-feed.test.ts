import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { feedContract } from '#core/testing/feed-contract';
import { MemoryLogger } from '#core/testing/memory-logger';
import { useTempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import type { EventEnvelope } from '../events/event-envelope';
import type { Audience, FeedBatch, FeedPage } from '../feed/feed.types';
import {
  FEED_RETENTION_MS,
  FEED_SEEN_MS,
  FEED_SILENT_MS,
} from '../feed/limits';
import { SqliteEventFeed } from './sqlite-event-feed';
import { SqliteFeed } from './sqlite-feed';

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

  test('лента сервиса — отказ, и чтению, и записи', async () => {
    await new SqliteEventFeed(file(), () => NOW).append([
      { envelope: envelope(10), to: 'all' },
    ]);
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

  test('файл шины лента сервиса не берёт', async () => {
    await open().send(PUB, batch());
    await expect(
      new SqliteEventFeed(file(), () => NOW).read('школа', null),
    ).rejects.toThrow('формат 2 новее известного 1');
  });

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
    const started = performance.now();
    await expect(feed.send(PUB, batch())).rejects.toThrow();
    await expect(read(feed)).rejects.toThrow();
    expect(performance.now() - started).toBeLessThan(1000);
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
      const started = performance.now();
      expect(ids(await read(feed))).toEqual([testUuid(10)]);
      // И готовый файл открывается без замка на запись.
      expect(ids(await read(reopen(logger)))).toEqual([testUuid(10)]);
      expect(performance.now() - started).toBeLessThan(1000);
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
});
