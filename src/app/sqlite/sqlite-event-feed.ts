import { Database, SQLiteError } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Clock } from '../context';
import type {
  EventFeed,
  FeedCursor,
  FeedEntry,
  FeedPage,
} from '../feed/feed.types';
import { FEED_RETENTION_MS } from '../feed/limits';
import { FEED_SELECT_LIMIT, type FeedRow, pageOf } from '../feed/page';
import { Lock } from '../uow/lock';

/** Формат файла, `PRAGMA user_version`. */
const FORMAT = 1;

/** Сколько ждать занятый файл — меньше клиентских 3 с. */
const BUSY_TIMEOUT_MS = 2000;

/**
 * Пауза между попытками — случайная, не больше этой и не растёт: растущая
 * отдаёт замок тому, кто пришёл позже, и ждущий дольше не дожидается вовсе.
 */
const RETRY_MAX_MS = 8;

const SCHEMA = `CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  name TEXT NOT NULL,
  at INTEGER NOT NULL,
  app TEXT,
  envelope TEXT
)`;

/** Чистка ищет просроченное на каждой записи: без индекса — всю таблицу. */
const AT_INDEX = 'CREATE INDEX IF NOT EXISTS events_at ON events (at)';

/**
 * Лента в файле SQLite: пишут и читают несколько процессов одной машины.
 * Файл открывается при первом обращении; запросы синхронные, а занятый файл
 * ждём таймером — процесс не стоит. Поля событий лежат открыто, стёртое
 * стирается и в файле (`secure_delete`).
 */
export class SqliteEventFeed implements EventFeed {
  private db: Database | undefined;
  /** Записи процесса — по очереди: иначе ожидание меняет события местами. */
  private readonly queue = new Lock();

  constructor(
    private readonly path: string,
    private readonly clock: Clock,
  ) {}

  append(entries: readonly FeedEntry[]): Promise<void> {
    if (entries.length === 0) return Promise.resolve();
    // Срок — от вызова: ожидание в очереди входит в него.
    const deadline = performance.now() + BUSY_TIMEOUT_MS;
    return this.queue.run(() =>
      this.patiently(deadline, () => this.write(entries)),
    );
  }

  read(app: string, after?: FeedCursor | null): Promise<FeedPage> {
    const deadline = performance.now() + BUSY_TIMEOUT_MS;
    // Одна транзакция: дописанное между запросами не пройдёт мимо `next`.
    return this.patiently(deadline, () =>
      this.transaction('BEGIN', (db) => this.page(db, app, after)),
    );
  }

  /** Одна попытка записи партии с чисткой. */
  protected write(entries: readonly FeedEntry[]): void {
    this.transaction('BEGIN IMMEDIATE', (db) => {
      const now = this.clock();
      this.expire(db, now);
      const insert = db.query(
        'INSERT INTO events (event_id, name, at, app, envelope) VALUES (?, ?, ?, ?, ?)',
      );
      for (const { envelope, to } of entries) {
        insert.run(
          envelope.eventId,
          envelope.name,
          now,
          to === 'all' ? null : to.app,
          JSON.stringify(envelope),
        );
      }
    });
  }

  /** События адресата после номера `after`. */
  protected select(db: Database, app: string, after: number): FeedRow[] {
    return db
      .query<FeedRow, [number, string, number]>(
        'SELECT seq, event_id AS eventId, envelope FROM events WHERE seq > ? AND envelope IS NOT NULL AND (app IS NULL OR app = ?) ORDER BY seq LIMIT ?',
      )
      .all(after, app, FEED_SELECT_LIMIT);
  }

  private page(
    db: Database,
    app: string,
    after: FeedCursor | null | undefined,
  ): FeedPage {
    if (after === undefined) {
      return { kind: 'page', events: [], next: this.head(db) };
    }
    if (!this.knows(db, after)) return { kind: 'lost', head: this.head(db) };
    const rows = this.select(db, app, after?.seq ?? 0);
    return pageOf(rows, this.head(db));
  }

  /** Есть ли место `after`; «было пусто» — пока ничего не стёрто. */
  private knows(db: Database, after: FeedCursor | null): boolean {
    if (after === null) {
      // Строка без конверта — всегда самая ранняя.
      const first = db
        .query<{ gone: number }, []>(
          'SELECT envelope IS NULL AS gone FROM events ORDER BY seq LIMIT 1',
        )
        .get();
      return first?.gone !== 1;
    }
    const row = db.query('SELECT 1 FROM events WHERE seq = ? AND event_id = ?');
    return row.get(after.seq, after.eventId) !== null;
  }

  private head(db: Database): FeedCursor | null {
    return db
      .query<FeedCursor, []>(
        'SELECT seq, event_id AS eventId FROM events ORDER BY seq DESC LIMIT 1',
      )
      .get();
  }

  /**
   * Всё раньше последнего просроченного стирается, у него — конверт: иначе
   * у тихого издателя новое событие стёрло бы номер, на котором стоят читатели.
   */
  private expire(db: Database, now: number): void {
    // `+seq` — чтобы искать по `events_at`: иначе SQLite идёт по номерам.
    const row = db
      .query<{ cut: number | null }, [number]>(
        'SELECT max(+seq) AS cut FROM events WHERE at < ?',
      )
      .get(now - FEED_RETENTION_MS);
    if (row === null || row.cut === null) return;
    db.query('DELETE FROM events WHERE seq < ?').run(row.cut);
    db.query('UPDATE events SET envelope = NULL WHERE seq = ?').run(row.cut);
  }

  /** Повторяет попытку, пока файл занят, до `deadline`. */
  private async patiently<T>(deadline: number, attempt: () => T): Promise<T> {
    for (;;) {
      try {
        return attempt();
      } catch (error) {
        if (!isBusy(error) || performance.now() >= deadline) throw error;
      }
      await Bun.sleep(1 + Math.random() * (RETRY_MAX_MS - 1));
    }
  }

  private transaction<T>(begin: string, body: (db: Database) => T): T {
    const db = this.open();
    db.run(begin);
    try {
      const result = body(db);
      db.run('COMMIT');
      return result;
    } catch (error) {
      if (db.inTransaction) db.run('ROLLBACK');
      throw error;
    }
  }

  /** Сбой открытия не запоминается: следующий вызов открывает заново. */
  private open(): Database {
    if (this.db !== undefined) return this.db;
    mkdirSync(dirname(this.path), { recursive: true });
    const db = new Database(this.path, { create: true });
    try {
      this.prepare(db);
    } catch (error) {
      db.close();
      throw error;
    }
    this.db = db;
    return db;
  }

  private prepare(db: Database): void {
    db.run('PRAGMA busy_timeout = 0');
    db.run('PRAGMA secure_delete = ON');
    const version = () =>
      db.query<{ user_version: number }, []>('PRAGMA user_version').get()
        ?.user_version ?? 0;
    const found = version();
    if (found > FORMAT) {
      throw new Error(
        `SqliteEventFeed: ${this.path} — формат ${found} новее известного ${FORMAT}`,
      );
    }
    if (found === FORMAT) return;
    db.run('BEGIN IMMEDIATE');
    try {
      db.run(SCHEMA);
      db.run(AT_INDEX);
      db.run(`PRAGMA user_version = ${FORMAT}`);
      db.run('COMMIT');
    } catch (error) {
      if (db.inTransaction) db.run('ROLLBACK');
      throw error;
    }
  }
}

function isBusy(error: unknown): boolean {
  return (
    error instanceof SQLiteError &&
    error.code?.startsWith('SQLITE_BUSY') === true
  );
}
