import type { Database } from 'bun:sqlite';
import * as v from 'valibot';
import type { AnyAggregateDef } from '#core/domain/aggregate/aggregate-def';
import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import type { AnyEventDef } from '#core/domain/events/event-def';
import { SecretSchema } from '#core/kernel/schema/secret-schema';
import type { Timestamp } from '#core/kernel/time/timestamp';
import type { Clock } from '../context';
import type { EventEnvelope } from '../events/event-envelope';
import type { FeedRoutes, Outgoing, OutgoingMark } from '../feed/feed.types';
import { routesByName } from '../feed/feed-routes';
import { FEED_RETENTION_MS } from '../feed/limits';
import type { ModuleStore } from '../uow/repository';
import { inTransaction, SqliteFile } from './sqlite-file';

/**
 * Запись фиксации: запросы в открытой транзакции; синхронная. Файл занят —
 * фиксация повторяется целиком, и запись исполняется снова: менять можно
 * только базу.
 */
export type SqliteWrite = (db: Database) => void;

/** Таблица агрегата: имя — имя агрегата; `schema` — команды `IF NOT EXISTS`. */
type Table = {
  readonly aggregate: AnyAggregateDef;
  readonly schema: string;
};

/** Чтение базы; файла нет — `empty`, и он не появляется. */
type Read = <T>(empty: T, body: (db: Database) => T) => Promise<T>;

/**
 * Таблица агрегата в базе; ответ — чтение, где она уже есть. Внутренний вход
 * репозитория: из `dmg-core/app/sqlite` не экспортируется.
 */
export let tableIn: (store: SqliteStore, table: Table) => Read;

/**
 * Чистка по времени отметки. `INDEXED BY`: сам SQLite берёт индекс статуса и
 * обходит все события за срок. Экспорт — для теста плана.
 */
export const EXPIRE_SQL =
  "DELETE FROM dmg_event INDEXED BY dmg_event_done WHERE status IN ('sent', 'own') AND status_at < ?";

/** Строка таблицы событий до вставки. */
type EventRow = {
  readonly envelope: EventEnvelope;
  readonly json: string;
};

/** Событие, как оно лежит в таблице. */
type StoredEvent = {
  readonly eventId: string;
  readonly name: string;
  readonly envelope: string;
};

/** Формат таблиц, `dmg_meta.format`; `user_version` — продукта. */
const FORMAT = 1;

/** Что база помнит о себе в `dmg_meta`. */
type Meta = ReadonlyMap<string, string>;

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS dmg_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS dmg_event (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  aggregate_id TEXT NOT NULL,
  name TEXT NOT NULL,
  at INTEGER NOT NULL,
  envelope TEXT NOT NULL,
  status TEXT NOT NULL,
  status_at INTEGER NOT NULL,
  reason TEXT
)`,
  // `pending` и `state`.
  'CREATE INDEX IF NOT EXISTS dmg_event_status ON dmg_event (status, seq)',
  // Чистка.
  "CREATE INDEX IF NOT EXISTS dmg_event_done ON dmg_event (status_at) WHERE status IN ('sent', 'own')",
  'CREATE INDEX IF NOT EXISTS dmg_event_aggregate ON dmg_event (aggregate_id, seq)',
];

/**
 * База модуля в файле SQLite: записи и события фиксации — одной транзакцией.
 * Пишут и читают несколько процессов одной машины; занятый файл ждём до 2 с,
 * затем исключение. Неверное объявление — исключение конструктора; спор с тем,
 * что база помнит (`outgoing`, `keep`, формат), — исключение обращения. Поля
 * событий лежат открыто; стёртое затирается и в файле, если его журнал не WAL,
 * — кроме редкого обрывка до `VACUUM`.
 */
export class SqliteStore implements ModuleStore<SqliteWrite>, Outgoing {
  readonly modules: readonly AnyModuleDef[];
  readonly outgoing: FeedRoutes | undefined;
  private readonly file: SqliteFile;
  private readonly clock: Clock;
  private readonly keep: 'forever' | undefined;
  /** События модулей базы по именам. */
  private readonly events: ReadonlyMap<string, AnyEventDef>;
  /** Имена событий с маршрутом: при записи они `new`, прочие — `own`. */
  private readonly routed: ReadonlySet<string>;
  /** Таблицы репозиториев по именам строчными: регистра SQLite не различает. */
  private readonly tables = new Map<string, Table>();
  /** Схемы, ещё не применённые к соединению. */
  private readonly unapplied = new Set<string>();

  static {
    tableIn = (store, table) => store.declare(table);
  }

  constructor(spec: {
    path: string;
    modules: readonly AnyModuleDef[];
    clock: Clock;
    outgoing?: FeedRoutes;
    /** `forever` — события не стираются никогда. */
    keep?: 'forever';
  }) {
    this.clock = spec.clock;
    this.keep = spec.keep;
    this.modules = spec.modules;
    this.outgoing = spec.outgoing;
    checkDeclaration(spec.modules, spec.outgoing);
    this.routed = new Set(spec.outgoing?.routes.map((r) => r.event.name));
    this.events = new Map(eventsIn(spec.modules).map((e) => [e.name, e]));
    this.file = new SqliteFile(spec.path, (db) => this.prepare(db));
  }

  async commit(
    writes: readonly SqliteWrite[],
    events: readonly EventEnvelope[],
  ): Promise<void> {
    if (writes.length === 0 && events.length === 0) return;
    // До ожидания: негодное событие не должно стоить ни одной записи.
    const rows = events.map((envelope) => this.row(envelope));
    await this.file.inTurn(() =>
      this.withTables('BEGIN IMMEDIATE', (db) => {
        for (const write of writes) apply(write, db);
        this.insert(db, rows);
        this.expire(db);
      }),
    );
  }

  /** История: события агрегата по порядку записи — пока не стёрты сроком. */
  eventsOf(aggregateId: string): Promise<readonly EventEnvelope[]> {
    return this.read([], (db) =>
      db
        .query<StoredEvent, [string]>(
          'SELECT event_id AS eventId, name, envelope FROM dmg_event WHERE aggregate_id = ? ORDER BY seq',
        )
        .all(aggregateId)
        .map(envelopeOf),
    );
  }

  /**
   * Разбирает `payload` каждого события схемой Def. Незнакомое имя и не по
   * схеме — `broken`, а не исключение: старое событие выкатку не останавливает.
   * Одной транзакцией: пока идёт, стоят и процесс, и записи в базу.
   */
  checkEvents(): Promise<{ checked: number; broken: number }> {
    return this.read({ checked: 0, broken: 0 }, (db) => {
      let checked = 0;
      let broken = 0;
      const all = db.query<{ name: string; envelope: string }, []>(
        'SELECT name, envelope FROM dmg_event',
      );
      for (const { name, envelope } of all.iterate()) {
        checked++;
        if (!this.parses(name, envelope)) broken++;
      }
      return { checked, broken };
    });
  }

  pending(limit: number): Promise<readonly EventEnvelope[]> {
    return this.read([], (db) =>
      db
        .query<StoredEvent, [number]>(
          "SELECT event_id AS eventId, name, envelope FROM dmg_event WHERE status = 'new' ORDER BY seq LIMIT ?",
        )
        .all(limit)
        .map(envelopeOf),
    );
  }

  async mark(marks: readonly OutgoingMark[]): Promise<void> {
    await this.change(undefined, (db) => {
      const now = this.clock();
      const update = db.query(
        "UPDATE dmg_event SET status = ?, status_at = ?, reason = ? WHERE event_id = ? AND status = 'new'",
      );
      for (const { eventId, status, reason } of marks) {
        update.run(status, now, reason ?? null, eventId);
      }
    });
  }

  resend(eventId?: string): Promise<number> {
    const sql =
      "UPDATE dmg_event SET status = 'new', status_at = ?, reason = NULL WHERE status = 'refused'";
    return this.change(0, (db) => {
      const now = this.clock();
      const { changes } =
        eventId === undefined
          ? db.query(sql).run(now)
          : db.query(`${sql} AND event_id = ?`).run(now, eventId);
      return changes;
    });
  }

  state(): Promise<{ new: number; refused: number; oldest?: Timestamp }> {
    return this.read({ new: 0, refused: 0 }, (db) => {
      const count = db.query<{ n: number }, [string]>(
        'SELECT count(*) AS n FROM dmg_event WHERE status = ?',
      );
      const first = db
        .query<{ at: number }, []>(
          "SELECT at FROM dmg_event WHERE status = 'new' ORDER BY seq LIMIT 1",
        )
        .get();
      return {
        new: count.get('new')?.n ?? 0,
        refused: count.get('refused')?.n ?? 0,
        ...(first === null ? {} : { oldest: first.at }),
      };
    });
  }

  /** Чтение базу не создаёт: файла нет — `empty`. */
  private async read<T>(empty: T, body: (db: Database) => T): Promise<T> {
    if (!this.file.exists()) return empty;
    return this.file.patiently(() => this.withTables('BEGIN', body));
  }

  /**
   * Транзакция, где таблицы репозиториев уже есть. Применёнными схемы
   * считаются после `COMMIT`: `ROLLBACK` стирает и таблицу.
   */
  private withTables<T>(begin: string, body: (db: Database) => T): T {
    const applied = [...this.unapplied];
    const result = this.file.transaction(begin, (db) => {
      // Другой процесс мог включить `outgoing` или `keep` после открытия.
      if (begin === 'BEGIN IMMEDIATE') this.accepted(db);
      for (const schema of applied) db.run(schema);
      return body(db);
    });
    for (const schema of applied) this.unapplied.delete(schema);
    return result;
  }

  private declare({ aggregate, schema }: Table): Read {
    const name = aggregate.name.toLowerCase();
    const known = this.tables.get(name);
    if (known === undefined) {
      this.tables.set(name, { aggregate, schema });
      this.unapplied.add(schema);
    } else if (known.aggregate !== aggregate || known.schema !== schema) {
      throw new Error(
        `SqliteRepository: таблица ${aggregate.name} уже объявлена иначе`,
      );
    }
    return (empty, body) => this.read(empty, body);
  }

  /** Правка записанного, по очереди с `commit`; файла нет — `empty`. */
  private async change<T>(empty: T, body: (db: Database) => T): Promise<T> {
    if (!this.file.exists()) return empty;
    return this.file.inTurn(() =>
      this.file.transaction('BEGIN IMMEDIATE', body),
    );
  }

  private parses(name: string, envelope: string): boolean {
    const def = this.events.get(name);
    if (def === undefined) return false;
    try {
      const { payload } = JSON.parse(envelope) as EventEnvelope;
      return v.safeParse(def.payload, payload).success;
    } catch {
      return false;
    }
  }

  private row(envelope: EventEnvelope): EventRow {
    const { name, eventId } = envelope;
    if (!this.events.has(name)) {
      throw new Error(`SqliteStore: событие ${name} — не из модулей базы`);
    }
    try {
      return { envelope, json: JSON.stringify(envelope) };
    } catch (error) {
      // Только имя ошибки: в её тексте могут быть значения полей.
      throw new Error(
        `SqliteStore: событие ${name} ${eventId}: конверт не сериализуется (${error instanceof Error ? error.name : typeof error})`,
      );
    }
  }

  private expire(db: Database): void {
    if (this.keep === 'forever') return;
    db.query(EXPIRE_SQL).run(this.clock() - FEED_RETENTION_MS);
  }

  private insert(db: Database, rows: readonly EventRow[]): void {
    const now = this.clock();
    const insert = db.query(
      'INSERT INTO dmg_event (event_id, aggregate_id, name, at, envelope, status, status_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const { envelope, json } of rows) {
      insert.run(
        envelope.eventId,
        envelope.aggregateId,
        envelope.name,
        envelope.occurredAt,
        json,
        this.routed.has(envelope.name) ? 'new' : 'own',
        now,
      );
    }
  }

  /** Отказ не меняет файла: сверка — до первой записи в него. */
  private prepare(db: Database): void {
    if (this.settled(this.accepted(db))) return;
    inTransaction(db, 'BEGIN IMMEDIATE', () => {
      // Сверка заново: до замка файл мог переписать другой процесс.
      this.accepted(db);
      for (const statement of SCHEMA) db.run(statement);
      this.remember(db);
    });
  }

  /** Что помнит файл; открыть его этим объявлением нельзя — исключение. */
  private accepted(db: Database): Meta {
    const meta = metaOf(db);
    const { path } = this.file;
    const refuse = (text: string): never => {
      throw new Error(`SqliteStore: ${path} ${text}`);
    };
    const format = Number(meta.get('format') ?? FORMAT);
    if (format > FORMAT) {
      refuse(`— формат ${format} новее известного ${FORMAT}`);
    }
    if (meta.has('outgoing') && this.outgoing === undefined) {
      refuse(
        'отдаёт события наружу, а открыта без outgoing; перестать отдавать — outgoing: { modules: [], routes: [] }',
      );
    }
    if (meta.has('keep') && this.keep === undefined) {
      refuse("хранит события вечно, а открыта без keep: 'forever'");
    }
    return meta;
  }

  /** Всё нужное уже записано — замок на запись не берётся. */
  private settled(meta: Meta): boolean {
    return (
      meta.has('format') &&
      meta.has('outgoing') === this.gives() &&
      (this.keep === undefined || meta.has('keep'))
    );
  }

  /** `outgoing` без маршрутов снимает память; `keep` кодом не снимается. */
  private remember(db: Database): void {
    const set = db.query(
      'INSERT OR REPLACE INTO dmg_meta (key, value) VALUES (?, ?)',
    );
    set.run('format', String(FORMAT));
    if (this.gives()) set.run('outgoing', '1');
    else db.run("DELETE FROM dmg_meta WHERE key = 'outgoing'");
    if (this.keep !== undefined) set.run('keep', this.keep);
  }

  private gives(): boolean {
    return this.routed.size > 0;
  }
}

function apply(write: SqliteWrite, db: Database): void {
  // Тип `void` пускает и `async`-функцию.
  const done: unknown = write(db);
  if (done instanceof Promise) {
    throw new Error(
      'SqliteStore: запись асинхронная — после await она шла бы мимо транзакции',
    );
  }
}

/** Без времени событие не встаёт в очередь, с чужим `eventId` — не отметится. */
function envelopeOf({ eventId, name, envelope }: StoredEvent): EventEnvelope {
  let parsed: EventEnvelope | null = null;
  try {
    parsed = JSON.parse(envelope) as EventEnvelope | null;
  } catch {
    // Причину не прикладываем: в тексте разбора бывают слова события.
  }
  if (parsed?.eventId === eventId && Number.isFinite(parsed.occurredAt)) {
    return parsed;
  }
  throw new Error(
    `SqliteStore: событие ${name} ${eventId}: конверт не прочесть`,
  );
}

function metaOf(db: Database): Meta {
  const table = db
    .query("SELECT 1 FROM sqlite_master WHERE name = 'dmg_meta'")
    .get();
  if (table === null) return new Map();
  return new Map(
    db
      .query<{ key: string; value: string }, []>(
        'SELECT key, value FROM dmg_meta',
      )
      .all()
      .map((r) => [r.key, r.value]),
  );
}

function eventsIn(modules: readonly AnyModuleDef[]): AnyEventDef[] {
  return modules.flatMap((m) =>
    m.aggregates.flatMap((a) => Object.values(a.events)),
  );
}

/** Неверное объявление — исключение сборки. */
function checkDeclaration(
  modules: readonly AnyModuleDef[],
  outgoing: FeedRoutes | undefined,
): void {
  for (const { name } of modules.flatMap((m) => m.aggregates)) {
    if (name.toLowerCase().startsWith('dmg_')) {
      throw new Error(
        `SqliteStore: агрегат ${name}: приставка dmg_ — у таблиц базы`,
      );
    }
  }
  const events = eventsIn(modules);
  // Таблица хранит все события, и внутренние.
  for (const { name, payload } of events) {
    if (SecretSchema.of(payload)) {
      throw new Error(
        `SqliteStore: событие ${name}: F.secret в базу не пишется`,
      );
    }
  }
  if (outgoing === undefined) return;
  // Маршрут объявлен на событие договора: с событием модуля сверяется имя.
  const own = new Set(events.map((e) => e.name));
  const routes = routesByName('SqliteStore', outgoing.modules, outgoing.routes);
  for (const name of routes.keys()) {
    if (!own.has(name)) {
      throw new Error(`SqliteStore: событие ${name} — не из модулей базы`);
    }
  }
}
