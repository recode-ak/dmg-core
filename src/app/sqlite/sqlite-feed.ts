import type { Database } from 'bun:sqlite';
import type { Clock, Logger } from '../context';
import type {
  Feed,
  FeedBatch,
  FeedCursor,
  FeedPage,
  FeedReceipt,
  FeedSource,
  FeedState,
} from '../feed/feed.types';
import { type Accepted, checkBatch, TAKEN } from '../feed/feed-batch';
import { FeedError } from '../feed/feed-error';
import { FEED_RETENTION_MS, FEED_RUN_MS, FEED_SEEN_MS } from '../feed/limits';
import {
  FEED_SELECT_LIMIT,
  type FeedRow,
  pageOf,
  type UnsignedPage,
} from '../feed/page';
import {
  absentOf,
  checkReader,
  FeedWarnings,
  onAir,
  type Presence,
  signed,
} from '../feed/presence';
import { inTransaction, isBusy, SqliteFile } from './sqlite-file';

/** Формат файла, `PRAGMA user_version`; 1 занят прежним форматом — журналом одного издателя. */
const FORMAT = 2;

/**
 * Метка файла шины, `PRAGMA application_id` («dmgf»): `user_version` у базы
 * продукта — его собственный.
 */
const APPLICATION_ID = 0x646d6766;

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

/** Исход записи событий. */
type Written = {
  /** Их `eventId` записан другим издателем. */
  readonly taken: FeedReceipt['refused'];
  /** Адресаты, которые не писали, не читали и не названы `known`. */
  readonly strangers: readonly string[];
};

/** Исход чтения; `due` — пора записать присутствие читателя. */
type Read = { readonly due: boolean } & (
  | { readonly page: FeedPage }
  | { readonly refusal: string }
);

/**
 * Шина в файле SQLite. Файл открывается при первом обращении; занятый файл
 * ждём таймером. Поля событий лежат открыто; стёртое затирается и в файле —
 * кроме редкого обрывка до `VACUUM`.
 */
export class SqliteFeed implements Feed {
  private readonly file: SqliteFile;
  private readonly path: string;
  private readonly clock: Clock;
  private readonly warnings: FeedWarnings;
  private readonly known: ((app: string) => boolean) | undefined;
  /** С этого момента шина слушает: раньше молчание издателя не считается. */
  private readonly since: number;

  /** `known` — имя есть в списке приложений: предупреждать о нём нечего. */
  constructor(spec: {
    path: string;
    clock: Clock;
    logger: Logger;
    known?: (app: string) => boolean;
  }) {
    this.known = spec.known;
    this.path = spec.path;
    this.clock = spec.clock;
    this.warnings = new FeedWarnings(spec.logger);
    this.since = spec.clock();
    this.file = new SqliteFile(spec.path, (db) => this.prepare(db));
  }

  async send(app: string, batch: FeedBatch): Promise<FeedReceipt> {
    const { accepted, refused } = checkBatch(app, batch);
    const { run } = batch;
    const bye = batch.bye === true;
    const { twice, taken, strangers } = await this.file.inTurn(() =>
      this.file.transaction('BEGIN IMMEDIATE', (db) => {
        const now = this.clock();
        this.expire(db, now);
        const twice = this.sign(db, app, { run, bye, now });
        return { twice, ...this.write(db, app, accepted, now) };
      }),
    );
    this.say(app, { twice, strangers });
    return { refused: [...refused, ...taken] };
  }

  from(publisher: string): FeedSource {
    return { read: (app, after) => this.read(publisher, app, after) };
  }

  /** Для `/health`: и читает, и пишет — не смогла, значит исключение. */
  state(): Promise<FeedState> {
    return this.file.patiently(() =>
      this.file.transaction('BEGIN IMMEDIATE', (db): FeedState => {
        // Настоящая запись, не меняющая данных.
        db.run(`PRAGMA user_version = ${FORMAT}`);
        const now = this.clock();
        const names = (table: 'publishers' | 'readers') =>
          db
            .query<{ name: string; at: number }, []>(
              `SELECT name, at FROM ${table} ORDER BY name`,
            )
            .all();
        const publishers = names('publishers').map(({ name, at }) => {
          const found = onAir(this.presence(db, name), now, this.since);
          if (typeof found !== 'string') return { name, at };
          // Строка есть, значит «не подключался» здесь не бывает.
          const absent = absentOf(found) as 'stopped' | 'silent';
          return { name, at, absent };
        });
        return { publishers, readers: names('readers') };
      }),
    );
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
        const due = this.due(db, app, now);
        const found = onAir(this.presence(db, publisher), now, this.since);
        if (typeof found === 'string') return { due, refusal: found };
        const { run, mark } = found;
        const page = this.page(db, publisher, app, after);
        return { due, page: { ...page, publisher: { run, mark } } };
      }),
    );
    if (read.due) this.seen(app);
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

  private write(
    db: Database,
    publisher: string,
    accepted: readonly Accepted[],
    at: number,
  ): Written {
    const insert = db.query(
      'INSERT INTO events (event_id, publisher, name, at, app, envelope) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (event_id) DO NOTHING',
    );
    const seen = db.query(
      'SELECT 1 FROM publishers WHERE name = ?1 UNION ALL SELECT 1 FROM readers WHERE name = ?1',
    );
    const owner = db.query<{ publisher: string }, [string]>(
      'SELECT publisher FROM events WHERE event_id = ?',
    );
    const strangers: string[] = [];
    const taken: FeedReceipt['refused'][number][] = [];
    for (const { eventId, name, app, envelope } of accepted) {
      insert.run(eventId, publisher, name, at, app, envelope);
      if (owner.get(eventId)?.publisher !== publisher) {
        taken.push({ eventId, reason: TAKEN });
        continue;
      }
      if (app !== null && seen.get(app) === null && !this.known?.(app)) {
        strangers.push(app);
      }
    }
    return { taken, strangers };
  }

  /** Присутствие читателя пишется не чаще раза в минуту. */
  private due(db: Database, app: string, now: number): boolean {
    const row = db
      .query<{ at: number }, [string]>('SELECT at FROM readers WHERE name = ?')
      .get(app);
    return row === null || now - row.at >= FEED_SEEN_MS;
  }

  /** Одна попытка: занятый файл не отнимает у читателя прочитанную страницу. */
  private seen(app: string): void {
    try {
      this.file.transaction('BEGIN IMMEDIATE', (db) =>
        db
          .query('INSERT OR REPLACE INTO readers VALUES (?, ?)')
          .run(app, this.clock()),
      );
    } catch (error) {
      // Запишет следующее чтение.
      if (!isBusy(error)) throw error;
    }
  }

  private page(
    db: Database,
    publisher: string,
    app: string,
    after: FeedCursor | null | undefined,
  ): UnsignedPage {
    if (after === undefined) {
      return { kind: 'page', events: [], next: this.head(db) };
    }
    if (!this.knows(db, after)) return { kind: 'lost', head: this.head(db) };
    const rows = this.select(db, publisher, app, after?.seq ?? 0);
    return pageOf(rows, this.head(db));
  }

  /** События издателя адресату после номера `after`. */
  protected select(
    db: Database,
    publisher: string,
    app: string,
    after: number,
  ): FeedRow[] {
    return db
      .query<FeedRow, [string, number, string, number]>(
        'SELECT seq, event_id AS eventId, envelope FROM events WHERE publisher = ? AND seq > ? AND envelope IS NOT NULL AND (app IS NULL OR app = ?) ORDER BY seq LIMIT ?',
      )
      .all(publisher, after, app, FEED_SELECT_LIMIT);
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
    if (this.ready(db)) return;
    inTransaction(db, 'BEGIN IMMEDIATE', () => {
      // Пока ждали замок, файл мог завести другой процесс.
      if (this.ready(db)) return;
      for (const statement of SCHEMA) db.run(statement);
      db.run(`PRAGMA application_id = ${APPLICATION_ID}`);
      db.run(`PRAGMA user_version = ${FORMAT}`);
    });
  }

  /** Файл шины — `true`, пустой — `false`; чужой или новее — исключение. */
  private ready(db: Database): boolean {
    const number = (sql: string) =>
      Object.values(db.query<Record<string, number>, []>(sql).get() ?? {})[0];
    const version = number('PRAGMA user_version') ?? 0;
    if (number('PRAGMA application_id') !== APPLICATION_ID) {
      if (version === 0 && number('SELECT count(*) FROM sqlite_master') === 0) {
        return false;
      }
      throw new Error(
        `SqliteFeed: ${this.path} — файл другой базы, шине нужен свой`,
      );
    }
    if (version > FORMAT) {
      throw new Error(
        `SqliteFeed: ${this.path} — формат ${version} новее известного ${FORMAT}`,
      );
    }
    return true;
  }
}
