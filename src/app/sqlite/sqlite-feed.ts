import type { Database } from 'bun:sqlite';
import type { Clock, Logger } from '../context';
import type {
  Feed,
  FeedBatch,
  FeedCursor,
  FeedPage,
  FeedReceipt,
  FeedSource,
} from '../feed/feed.types';
import { type Accepted, checkBatch } from '../feed/feed-batch';
import { FeedError } from '../feed/feed-error';
import { FEED_RETENTION_MS, FEED_RUN_MS, FEED_SEEN_MS } from '../feed/limits';
import { FEED_SELECT_LIMIT, type FeedRow, pageOf } from '../feed/page';
import {
  checkReader,
  FeedWarnings,
  onAir,
  type Presence,
  signed,
} from '../feed/presence';
import { inTransaction, SqliteFile } from './sqlite-file';

/** Формат файла, `PRAGMA user_version`; 1 — лента одного издателя. */
const FORMAT = 2;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    publisher TEXT NOT NULL,
    name TEXT NOT NULL,
    at INTEGER NOT NULL,
    app TEXT,
    envelope TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS events_publisher ON events (publisher, seq)',
  'CREATE INDEX IF NOT EXISTS events_at ON events (at)',
  `CREATE TABLE IF NOT EXISTS publishers (
    name TEXT PRIMARY KEY,
    run TEXT NOT NULL,
    mark INTEGER NOT NULL,
    at INTEGER NOT NULL,
    gone INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS runs (
    publisher TEXT NOT NULL,
    run TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (publisher, run)
  )`,
  'CREATE TABLE IF NOT EXISTS readers (name TEXT PRIMARY KEY, at INTEGER NOT NULL)',
];

/** Что сказать в лог после фиксации партии. */
type Said = { readonly twice: boolean; readonly strangers: readonly string[] };

/** Исход чтения: отказ бросается после фиксации присутствия читателя. */
type Read = { readonly page: FeedPage } | { readonly refusal: string };

/**
 * Шина в файле SQLite. Файл открывается при первом обращении; занятый файл
 * ждём таймером. Поля событий лежат открыто, стёртое стирается и в файле.
 */
export class SqliteFeed implements Feed {
  private readonly file: SqliteFile;
  private readonly path: string;
  private readonly clock: Clock;
  private readonly warnings: FeedWarnings;
  /** С этого момента шина слушает: раньше молчание издателя не считается. */
  private readonly since: number;

  constructor(spec: { path: string; clock: Clock; logger: Logger }) {
    this.path = spec.path;
    this.clock = spec.clock;
    this.warnings = new FeedWarnings(spec.logger);
    this.since = spec.clock();
    this.file = new SqliteFile(spec.path, (db) => this.prepare(db));
  }

  async send(app: string, batch: FeedBatch): Promise<FeedReceipt> {
    const { accepted, refused } = checkBatch(app, batch);
    const { run, bye = false } = batch;
    const said = await this.file.inTurn(() =>
      this.file.transaction('BEGIN IMMEDIATE', (db) => {
        const now = this.clock();
        this.expire(db, now);
        const twice = this.sign(db, app, { run, bye, now });
        return { twice, strangers: this.write(db, app, accepted, now) };
      }),
    );
    this.say(app, said);
    return { refused };
  }

  from(publisher: string): FeedSource {
    return { read: (app, after) => this.read(publisher, app, after) };
  }

  private async read(
    publisher: string,
    app: string,
    after: FeedCursor | null | undefined,
  ): Promise<FeedPage> {
    checkReader(publisher, app);
    // Одна транзакция: дописанное между запросами не пройдёт мимо `next`.
    const read = await this.file.patiently(() =>
      this.file.transaction('BEGIN', (db): Read => {
        const now = this.clock();
        this.seen(db, app, now);
        const found = onAir(this.presence(db, publisher), now, this.since);
        if (typeof found === 'string') return { refusal: found };
        const { run, mark } = found;
        const page = this.page(db, publisher, app, after);
        return { page: { ...page, publisher: { run, mark } } };
      }),
    );
    if ('refusal' in read) throw new FeedError('unavailable', read.refusal);
    return read.page;
  }

  private say(app: string, { twice, strangers }: Said): void {
    if (twice) this.warnings.twice(app);
    for (const stranger of strangers) this.warnings.stranger(stranger);
  }

  /** Отметка издателя партией; `true` — отметился прежний запуск. */
  private sign(
    db: Database,
    app: string,
    sign: { run: string; bye: boolean; now: number },
  ): boolean {
    const { run, now } = sign;
    db.query('DELETE FROM runs WHERE publisher = ? AND at < ?').run(
      app,
      now - FEED_RUN_MS,
    );
    const known =
      db
        .query('SELECT 1 FROM runs WHERE publisher = ? AND run = ?')
        .get(app, run) !== null;
    const next = signed(this.presence(db, app), { ...sign, known });
    if (next === undefined) return false;
    const { presence } = next;
    db.query('INSERT OR REPLACE INTO publishers VALUES (?, ?, ?, ?, ?)').run(
      app,
      presence.run,
      presence.mark,
      presence.at,
      presence.gone,
    );
    db.query('INSERT OR REPLACE INTO runs VALUES (?, ?, ?)').run(app, run, now);
    return next.twice;
  }

  private presence(db: Database, name: string): Presence | undefined {
    const row = db
      .query<Omit<Presence, 'gone'> & { gone: number }, [string]>(
        'SELECT run, mark, at, gone FROM publishers WHERE name = ?',
      )
      .get(name);
    return row === null ? undefined : { ...row, gone: row.gone === 1 };
  }

  /** События партии; ответ — адресаты, которые не писали и не читали. */
  private write(
    db: Database,
    publisher: string,
    accepted: readonly Accepted[],
    at: number,
  ): string[] {
    const insert = db.query(
      'INSERT INTO events (event_id, publisher, name, at, app, envelope) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (event_id) DO NOTHING',
    );
    const known = db.query(
      'SELECT 1 FROM publishers WHERE name = ?1 UNION ALL SELECT 1 FROM readers WHERE name = ?1',
    );
    const strangers: string[] = [];
    for (const { eventId, name, app, envelope } of accepted) {
      insert.run(eventId, publisher, name, at, app, envelope);
      if (app !== null && known.get(app) === null) strangers.push(app);
    }
    return strangers;
  }

  /** Присутствие читателя: не чаще раза в минуту, иначе чтение не пишет. */
  private seen(db: Database, app: string, now: number): void {
    const row = db
      .query<{ at: number }, [string]>('SELECT at FROM readers WHERE name = ?')
      .get(app);
    if (row !== null && now - row.at < FEED_SEEN_MS) return;
    db.query('INSERT OR REPLACE INTO readers VALUES (?, ?)').run(app, now);
  }

  private page(
    db: Database,
    publisher: string,
    app: string,
    after: FeedCursor | null | undefined,
  ): FeedPage {
    if (after === undefined) {
      return { kind: 'page', events: [], next: this.head(db) };
    }
    if (!this.knows(db, after)) return { kind: 'lost', head: this.head(db) };
    const rows = db
      .query<FeedRow, [string, number, string, number]>(
        'SELECT seq, event_id AS eventId, envelope FROM events WHERE publisher = ? AND seq > ? AND envelope IS NOT NULL AND (app IS NULL OR app = ?) ORDER BY seq LIMIT ?',
      )
      .all(publisher, after?.seq ?? 0, app, FEED_SELECT_LIMIT);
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

  /** Всё раньше последнего просроченного стирается, у него — конверт. */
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

  private prepare(db: Database): void {
    const found =
      db.query<{ user_version: number }, []>('PRAGMA user_version').get()
        ?.user_version ?? 0;
    if (found === 1) {
      throw new Error(
        `SqliteFeed: ${this.path} — лента сервиса прежнего формата, шине нужен свой файл`,
      );
    }
    if (found > FORMAT) {
      throw new Error(
        `SqliteFeed: ${this.path} — формат ${found} новее известного ${FORMAT}`,
      );
    }
    if (found === FORMAT) return;
    inTransaction(db, 'BEGIN IMMEDIATE', () => {
      for (const statement of SCHEMA) db.run(statement);
      db.run(`PRAGMA user_version = ${FORMAT}`);
    });
  }
}
