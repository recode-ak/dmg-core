import { Database, SQLiteError } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { eventFeedContract } from '#core/testing/event-feed-contract';
import { TempDir, useTempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import type { EventEnvelope } from '../events/event-envelope';
import type { FeedEntry, FeedPage } from '../feed/feed.types';
import { FEED_RETENTION_MS } from '../feed/limits';
import { SqliteEventFeed } from './sqlite-event-feed';

const FILE = 'feed.db';
const NOW = Date.UTC(2026, 11, 26);

eventFeedContract({
  name: 'SqliteEventFeed',
  open: ({ dir, clock }) => ({
    feed: new SqliteEventFeed(dir.file(FILE), clock),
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

const entry = (n: number, payload: object = {}): FeedEntry => ({
  to: 'all',
  envelope: {
    name: 'todo.task.created',
    payload,
    eventId: testUuid(n),
    occurredAt: NOW,
    aggregateId: testUuid(1),
    cause: { kind: 'request', requestId: `r-${n}` },
    correlationId: `c-${n}`,
  } as EventEnvelope,
});

/** Отказ по занятому файлу — `undefined`, прочее — дальше. */
function busy(error: unknown): undefined {
  if (error instanceof SQLiteError && error.code === 'SQLITE_BUSY') return;
  throw error;
}

const ids = (page: FeedPage): string[] =>
  page.kind === 'page'
    ? page.events.map((e) => (e.envelope as EventEnvelope).eventId)
    : [page.kind];

describe('SqliteEventFeed — файл', () => {
  const dir = useTempDir('sqlite-feed-');
  const file = () => dir().file('data', FILE);
  const open = (clock = () => NOW) => new SqliteEventFeed(file(), clock);

  test('конструктор диска не касается; каталог — при первом обращении', async () => {
    const feed = open();
    expect(existsSync(dir().file('data'))).toBe(false);
    await feed.append([entry(10)]);
    expect(existsSync(file())).toBe(true);
  });

  test('второй экземпляр читает записанное первым', async () => {
    await open().append([entry(10), entry(11)]);
    expect(ids(await open().read('бот', null))).toEqual([
      testUuid(10),
      testUuid(11),
    ]);
  });

  test('формат новее — отказ с версией', async () => {
    await open().append([entry(10)]);
    const db = new Database(file());
    db.run('PRAGMA user_version = 2');
    db.close();
    await expect(open().read('бот', null)).rejects.toThrow('2');
    await expect(open().append([entry(11)])).rejects.toThrow('2');
  });

  test('битый файл — запись и чтение бросают; удалён — тот же экземпляр работает', async () => {
    const path = dir().file(FILE);
    writeFileSync(path, 'не база '.repeat(100));
    const feed = new SqliteEventFeed(path, () => NOW);
    const started = performance.now();
    await expect(feed.append([entry(10)])).rejects.toThrow();
    await expect(feed.read('бот', null)).rejects.toThrow();
    // Не занятый файл не ждут: отказ сразу, а не по сроку замка.
    expect(performance.now() - started).toBeLessThan(1000);
    rmSync(path);
    await feed.append([entry(10)]);
    expect(ids(await feed.read('бот', null))).toEqual([testUuid(10)]);
  });

  test('занят дольше 2 с — отказ; срок считается вместе с очередью', async () => {
    const feed = open();
    await feed.append([entry(10)]);
    const release = occupy(file());
    const started = performance.now();
    const results = await Promise.allSettled([
      feed.append([entry(11)]),
      feed.append([entry(12)]),
      feed.append([entry(13)]),
    ]);
    const waited = performance.now() - started;
    release();
    expect(results.map((r) => r.status)).toEqual([
      'rejected',
      'rejected',
      'rejected',
    ]);
    expect(waited).toBeGreaterThanOrEqual(1900);
    expect(waited).toBeLessThan(3500);
    expect(ids(await feed.read('бот', null))).toEqual([testUuid(10)]);
  }, 10_000);

  test('ожидание замка не останавливает процесс', async () => {
    const feed = open();
    await feed.append([entry(10)]);
    const release = occupy(file());
    const read = feed.read('бот', null);
    const written = feed.append([entry(11)]);
    // Таймер срабатывает, пока лента ждёт.
    await Bun.sleep(30);
    release();
    await written;
    expect(ids(await read)).toContain(testUuid(10));
  });

  test('запись между выборкой и концом ленты приходит следующей страницей', async () => {
    /** Вклинивает чужую запись после выборки, до чтения конца. */
    class Interleaved extends SqliteEventFeed {
      between: (() => void) | undefined;
      protected override select(db: Database, app: string, after: number) {
        const rows = super.select(db, app, after);
        this.between?.();
        this.between = undefined;
        return rows;
      }
    }
    /** Одна попытка записи без ожидания и очереди. */
    class Raw extends SqliteEventFeed {
      attempt(entries: readonly FeedEntry[]): void {
        this.write(entries);
      }
    }
    const reader = new Interleaved(file(), () => NOW);
    const writer = new Raw(file(), () => NOW);
    await writer.append([entry(10)]);
    let refused: unknown;
    reader.between = () => {
      try {
        writer.attempt([entry(11)]);
      } catch (error) {
        refused = error;
      }
    };
    const page = await reader.read('бот', null);
    if (page.kind !== 'page') throw new Error(page.kind);
    if (refused !== undefined) await writer.append([entry(11)]);
    const next = await reader.read('бот', page.next);
    expect([...ids(page), ...ids(next)]).toEqual([testUuid(10), testUuid(11)]);
  });

  test('после чистки слов прежнего события в файле нет', async () => {
    let now = NOW;
    const feed = open(() => now);
    const secret = (n: number) => `Иванова-${n}-`.repeat(40);
    await feed.append([1, 2, 3].map((n) => entry(n + 10, { name: secret(n) })));
    const bytes = () => readFileSync(file());
    expect(bytes().includes('Иванова-1-')).toBe(true);
    now += FEED_RETENTION_MS + 1;
    await feed.append([entry(20, { name: 'новое' })]);
    for (const n of [1, 2, 3]) {
      expect(bytes().includes(`Иванова-${n}-`)).toBe(false);
    }
    expect(bytes().includes('новое')).toBe(true);
  });
});

describe('SqliteEventFeed — процессы', () => {
  test('три пишут, четвёртый читает: ни пропуска, ни повтора, ни перестановки', async () => {
    using dir = TempDir.create('sqlite-feed-processes-');
    const path = dir.file(FILE);
    const count = 200;
    const writers = ['a', 'b', 'c'].map((name) =>
      Bun.spawn(
        [
          'bun',
          `${import.meta.dir}/feed-writer.test-kit.ts`,
          path,
          name,
          String(count),
        ],
        { stdin: 'ignore', stdout: 'inherit', stderr: 'inherit' },
      ),
    );
    const reader = new SqliteEventFeed(path, Date.now);
    const seen: string[] = [];
    let cursor: { seq: number; eventId: string } | null = null;
    let writing = true;
    const finished = Promise.all(writers.map((w) => w.exited)).then((codes) => {
      writing = false;
      return codes;
    });
    // Предел: лента, что отдаёт одно и то же, не должна крутить тест вечно.
    const deadline = performance.now() + 45_000;
    while (performance.now() < deadline && seen.length <= count * 3) {
      // Писали ли ещё до этого чтения: пустая страница после конца — всё.
      const more = writing;
      // Не дождался замка — как читатель приложения, спросит снова.
      const page: FeedPage | undefined = await reader
        .read('бот', cursor)
        .catch(busy);
      if (page === undefined) continue;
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
