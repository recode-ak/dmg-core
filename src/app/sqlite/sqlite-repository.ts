import { type Database, SQLiteError, type SQLQueryBindings } from 'bun:sqlite';
import * as v from 'valibot';
import type { Aggregate } from '#core/domain/aggregate/aggregate';
import type { StateOf } from '#core/domain/aggregate/aggregate.types';
import type { AnyAggregateDef } from '#core/domain/aggregate/aggregate-def';
import { type StoredRepository, VersionConflict } from '../uow/repository';
import { type SqliteStore, type SqliteWrite, tableIn } from './sqlite-store';

/** Значения столбцов, по которым ищут. */
export type SqliteColumns = Readonly<Record<string, SQLQueryBindings>>;

/** Запись, которую не прочесть. `reason` — без слов записи. */
export type BrokenRecord = { readonly uuid: string; readonly reason: string };

type Row = { readonly uuid: string; readonly state: unknown };

/**
 * Агрегаты в базе модуля: таблица с именем агрегата — `uuid`, `version`,
 * `state` и столбцы, по которым ищут. Версию сверяет сам запрос записи. Пишет
 * только фиксация базы (`UoW`), вместе с событиями; `save` — отказ.
 */
export abstract class SqliteRepository<
  D extends AnyAggregateDef,
  A extends Aggregate<D, unknown>,
> implements StoredRepository<A, SqliteWrite>
{
  private readonly read: ReturnType<typeof tableIn>;

  /**
   * `schema` — команды с `IF NOT EXISTS`: таблица агрегата и всё, что лежит
   * рядом с ней.
   */
  protected constructor(
    readonly aggregate: D,
    readonly store: SqliteStore,
    schema: string,
    private readonly restore: (state: StateOf<D>) => A,
  ) {
    if (!store.modules.some((m) => m.aggregates.includes(aggregate))) {
      throw new Error(
        `SqliteRepository: агрегат ${aggregate.name} — не из модулей базы`,
      );
    }
    this.read = tableIn(store, { aggregate, schema });
  }

  async findById(uuid: string): Promise<A | undefined> {
    const [found] = await this.found('WHERE uuid = ?', uuid);
    return found;
  }

  /**
   * Снимок, версии и столбцы берутся сразу; `writeBeside` исполняется в
   * транзакции. Версия не та, uuid или другой уникальный столбец занят —
   * `VersionConflict`.
   */
  writeOf(ar: A): SqliteWrite {
    const { uuid, version, storedVersion } = ar;
    const row: SqliteColumns = {
      ...this.columns(ar),
      version,
      state: this.encode(ar.snapshot() as StateOf<D>),
    };
    const names = Object.keys(row).map((column) => `"${column}"`);
    const values = Object.values(row);
    const [sql, key] =
      storedVersion === undefined
        ? [
            `INSERT INTO ${this.table} (${names.join(', ')}, uuid) VALUES (${names.map(() => '?').join(', ')}, ?) ON CONFLICT DO NOTHING`,
            [uuid],
          ]
        : [
            `UPDATE ${this.table} SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE uuid = ? AND version = ?`,
            [uuid, storedVersion],
          ];
    return (db) => {
      if (!written(db, sql, [...values, ...key])) {
        throw new VersionConflict(this.aggregate, uuid);
      }
      // `Promise` от асинхронной `writeBeside` уходит базе — та откажет.
      return this.writeBeside(db, ar);
    };
  }

  save(_ar: A): Promise<never> {
    const { name } = this.aggregate;
    return Promise.reject(
      new Error(
        `SqliteRepository: ${name} пишет только UoW; в посеве и тестах — store.commit([repo.writeOf(ar)], [])`,
      ),
    );
  }

  /**
   * Все записи по одной проходят разбор и схему; ответ — сколько их, негодная —
   * исключение. Так выкатка узнаёт, читает ли эта версия лежащее. Одной
   * транзакцией: пока идёт, стоят и процесс, и записи в базу.
   */
  checkRecords(): Promise<number> {
    return this.read(0, (db) => {
      let checked = 0;
      const all = db.query<Row, []>(`SELECT uuid, state FROM ${this.table}`);
      for (const row of all.iterate()) {
        this.restored(row);
        checked++;
      }
      return checked;
    });
  }

  /** Столбцы записи, кроме `uuid`, `version` и `state`. */
  protected abstract columns(ar: A): SqliteColumns;

  /**
   * Что пишется вместе с агрегатом: синхронно, меняет только базу; может
   * исполниться несколько раз. `ar` — сам агрегат в этот миг, а не снимок
   * `writeOf`.
   */
  protected writeBeside(_db: Database, _ar: A): void {}

  protected encode(state: StateOf<D>): SQLQueryBindings {
    return JSON.stringify(state);
  }

  protected decode(stored: unknown): unknown {
    return JSON.parse(stored as string);
  }

  /** Агрегаты по условию; базы ещё нет — и их нет. */
  protected async found(
    where: string,
    ...params: SQLQueryBindings[]
  ): Promise<A[]> {
    const rows = await this.undecodedRows(where, params);
    return rows.map((row) => this.restored(row));
  }

  /**
   * То же, но негодная запись не отнимает остальные: она в `broken`, с тем же
   * текстом, что в исключении `found`. Сбой базы — исключение.
   */
  protected async foundReadable(
    where: string,
    ...params: SQLQueryBindings[]
  ): Promise<{ readable: A[]; broken: BrokenRecord[] }> {
    const readable: A[] = [];
    const broken: BrokenRecord[] = [];
    for (const row of await this.undecodedRows(where, params)) {
      try {
        readable.push(this.restored(row));
      } catch (error) {
        const { message } = error as Error;
        broken.push({ uuid: row.uuid, reason: message });
      }
    }
    return { readable, broken };
  }

  /**
   * Свой запрос целиком: счёт, столбцы, соседние таблицы; базы ещё нет — пусто.
   * Только чтение: пишущий запрос SQLite отвергает. `R` не сверяется.
   */
  protected rows<R>(sql: string, ...params: SQLQueryBindings[]): Promise<R[]> {
    return this.read<R[]>([], (db) => {
      // Не раньше: в этой же транзакции создаются таблицы.
      db.run('PRAGMA query_only = ON');
      try {
        // Не `db.query`: запрос из его кэша после `EXPLAIN` остаётся
        // незавершённым, и соединение не может зафиксировать транзакцию.
        using query = db.prepare<R, SQLQueryBindings[]>(sql);
        return query.all(...params);
      } finally {
        // Соединение одно с фиксацией.
        db.run('PRAGMA query_only = OFF');
      }
    });
  }

  /** Строки записей по условию, ещё не разобранные. */
  private undecodedRows(
    where: string,
    params: SQLQueryBindings[],
  ): Promise<Row[]> {
    return this.read<Row[]>([], (db) =>
      db
        .query<Row, SQLQueryBindings[]>(
          `SELECT uuid, state FROM ${this.table} ${where}`,
        )
        .all(...params),
    );
  }

  private get table(): string {
    return `"${this.aggregate.name}"`;
  }

  /** Причину не прикладываем: в тексте разбора бывают слова записи. */
  private restored({ uuid, state }: Row): A {
    const { label, state: schema } = this.aggregate;
    const broken = (where: string) =>
      new Error(`${label} ${uuid} — не прочесть: ${where}`);
    const named = (error: unknown) =>
      error instanceof Error ? error.name : typeof error;
    let decoded: unknown;
    try {
      decoded = this.decode(state);
    } catch {
      throw broken('запись повреждена');
    }
    let parsed: v.SafeParseResult<typeof schema>;
    try {
      parsed = v.safeParse(schema, decoded);
    } catch (error) {
      throw broken(`не по схеме — проверка бросила (${named(error)})`);
    }
    if (parsed.success) {
      try {
        return this.restore(parsed.output as StateOf<D>);
      } catch (error) {
        throw broken(`не восстановить (${named(error)})`);
      }
    }
    // Незнакомое поле само бывает словом: называем только поля схемы.
    const wrong = parsed.issues.map((i) => i.path?.[0]?.key);
    const known = fieldsOf(schema).filter((name) => wrong.includes(name));
    throw broken(`не по схеме — ${known.join(', ') || 'незнакомое поле'}`);
  }
}

/**
 * Строка записана. Занятый уникальный столбец `UPDATE` отвечает исключением;
 * `UPDATE OR IGNORE` проглотил бы и `NOT NULL`.
 */
function written(
  db: Database,
  sql: string,
  values: SQLQueryBindings[],
): boolean {
  try {
    return db.query(sql).run(...values).changes > 0;
  } catch (error) {
    const taken =
      error instanceof SQLiteError && error.code === 'SQLITE_CONSTRAINT_UNIQUE';
    if (taken) return false;
    throw error;
  }
}

/** Поля схемы state, у `variant` — всех вариантов. */
function fieldsOf(schema: object): string[] {
  if ('entries' in schema) return Object.keys(schema.entries as object);
  if (!('options' in schema)) return [];
  return [...new Set((schema.options as object[]).flatMap(fieldsOf))];
}
