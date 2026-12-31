// Агрегаты и репозиторий для тестов `SqliteRepository`: документ с соседней
// таблицей `doc_log` (`writeBeside`) и агрегаты с именами `order`, `job-run`.
import type { Database, SQLQueryBindings } from 'bun:sqlite';
import * as v from 'valibot';
import { Aggregate } from '#core/domain/aggregate/aggregate';
import type { StateOf } from '#core/domain/aggregate/aggregate.types';
import {
  AggregateDef,
  type AnyAggregateDef,
} from '#core/domain/aggregate/aggregate-def';
import { ModuleDef } from '#core/domain/contracts/module-def';
import { EventDef } from '#core/domain/events/event-def';
import { ErrorDef } from '#core/kernel/errors/error-def';
import { BaseEntityFields, F } from '#core/kernel/fields/fields';
import { ok } from '#core/kernel/result/result';
import { Trace } from '#core/kernel/trace/trace';
import { testUuid } from '#core/testing/test-uuid';
import type { Outbox } from '../events/outbox';
import { UnitOfWork } from '../uow/unit-of-work';
import { type SqliteColumns, SqliteRepository } from './sqlite-repository';
import { SqliteStore } from './sqlite-store';

export const AT = Date.UTC(2026, 11, 26);

export const DocEvents = EventDef.define('shop.doc', {
  changed: {
    label: 'Изменён',
    description: 'Документ изменён.',
    exposed: false,
    payload: v.object({ text: F.string('текст') }),
  },
});

const DocState = v.strictObject({
  ...BaseEntityFields,
  text: F.string('текст'),
  tag: v.nullable(F.string('метка')),
  slug: v.optional(F.string('имя в адресе')),
});

export const DocArDef = AggregateDef.define({
  name: 'doc',
  label: 'Документ',
  description: 'Документ склада.',
  state: DocState,
  events: DocEvents,
  errors: ErrorDef.define('DOC', {}),
});

export type DocState = v.InferOutput<typeof DocState>;

export class DocAr extends Aggregate<typeof DocArDef> {
  private constructor(state: DocState) {
    super(DocArDef, state);
  }

  static create(
    uuid: string,
    text: string,
    extra: { tag?: string | null; slug?: string } = {},
  ): DocAr {
    return new DocAr({
      ...DocAr.newState(uuid, AT),
      text,
      tag: 'общая',
      ...extra,
    });
  }

  static restore(state: DocState): DocAr {
    return new DocAr(state);
  }

  get tag(): string | null {
    return this.state.tag;
  }

  get slug(): string | undefined {
    return this.state.slug;
  }

  get text(): string {
    return this.state.text;
  }

  /** Новый текст; `slug` не задан — снимается. Событие `changed`. */
  write(text: string, slug?: string): void {
    this.change(AT + 1, (draft, emit) => {
      draft.text = text;
      if (slug === undefined) delete draft.slug;
      else draft.slug = slug;
      emit(DocEvents.changed.make({ text }));
      return ok();
    });
  }
}

export const DOC_SCHEMA = `
  CREATE TABLE IF NOT EXISTS "doc" (
    uuid TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    state NOT NULL,
    tag TEXT NOT NULL,
    slug TEXT UNIQUE
  );
  CREATE TABLE IF NOT EXISTS doc_log (uuid TEXT NOT NULL, version INTEGER NOT NULL);
`;

export class DocRepo extends SqliteRepository<typeof DocArDef, DocAr> {
  constructor(store: SqliteStore, schema = DOC_SCHEMA) {
    super(DocArDef, store, schema, DocAr.restore);
  }

  where(where: string, ...params: string[]): Promise<DocAr[]> {
    return this.found(where, ...params);
  }

  readable(where: string, ...params: SQLQueryBindings[]) {
    return this.foundReadable(where, ...params);
  }

  select<R>(sql: string, ...params: SQLQueryBindings[]): Promise<R[]> {
    return this.rows<R>(sql, ...params);
  }

  protected columns(ar: DocAr): SqliteColumns {
    return { tag: ar.tag, slug: ar.slug ?? null };
  }

  protected override writeBeside(db: Database, ar: DocAr): void {
    db.query('INSERT INTO doc_log VALUES (?, ?)').run(ar.uuid, ar.version);
  }
}

/** Агрегат без поведения — для имён таблиц, которые SQL без кавычек не берёт. */
export const plain = <const N extends string>(name: N) =>
  AggregateDef.define({
    name,
    label: 'Запись',
    description: 'Запись склада.',
    state: v.object({ ...BaseEntityFields }),
    events: {},
    errors: ErrorDef.define('PLAIN', {}),
  });

export const OrderArDef = plain('order');
export const JobRunArDef = plain('job-run');

export class Plain<
  D extends typeof OrderArDef | typeof JobRunArDef,
> extends Aggregate<D> {
  static of<D extends typeof OrderArDef | typeof JobRunArDef>(
    def: D,
    uuid: string,
  ): Plain<D> {
    return new Plain(def, {
      ...Plain.newState(uuid, AT),
    } as StateOf<D>);
  }

  static restoreAs<D extends typeof OrderArDef | typeof JobRunArDef>(def: D) {
    return (state: StateOf<D>) => new Plain(def, state);
  }
}

export class PlainRepo<
  D extends typeof OrderArDef | typeof JobRunArDef,
> extends SqliteRepository<D, Plain<D>> {
  constructor(def: D, store: SqliteStore, schema = plainSchema(def.name)) {
    super(def, store, schema, Plain.restoreAs(def));
  }

  protected columns(): SqliteColumns {
    return {};
  }
}

export const plainSchema = (table: string) =>
  `CREATE TABLE IF NOT EXISTS "${table}" (uuid TEXT PRIMARY KEY, version INTEGER NOT NULL, state TEXT NOT NULL)`;

export const ShapeArDef = AggregateDef.define({
  name: 'shape',
  label: 'Фигура',
  description: 'Фигура склада: состояние — один из вариантов.',
  state: v.variant('kind', [
    v.object({
      ...BaseEntityFields,
      kind: v.literal('round'),
      radius: v.number(),
    }),
    v.object({ ...BaseEntityFields, kind: v.literal('flat') }),
  ]),
  events: {},
  errors: ErrorDef.define('SHAPE', {}),
});

export class ShapeRepo extends SqliteRepository<typeof ShapeArDef, ShapeAr> {
  constructor(store: SqliteStore) {
    super(ShapeArDef, store, plainSchema('shape'), ShapeAr.restore);
  }

  protected columns(): SqliteColumns {
    return {};
  }
}

export class ShapeAr extends Aggregate<typeof ShapeArDef> {
  static restore(state: StateOf<typeof ShapeArDef>): ShapeAr {
    return new ShapeAr(ShapeArDef, state);
  }
}

export const moduleWith = (name: string, aggregates: AnyAggregateDef[]) =>
  ModuleDef.define({
    name,
    label: 'Склад',
    description: 'Модуль склада.',
    dependsOn: [],
    aggregates,
    useCases: [],
    reactions: [],
    jobs: [],
  });

export const DocModuleDef = moduleWith('shop', [
  DocArDef,
  OrderArDef,
  JobRunArDef,
  ShapeArDef,
]);

export const docStore = (
  path: string,
  clock: () => number = () => AT,
  keep?: 'forever',
) => new SqliteStore({ path, modules: [DocModuleDef], clock, keep });

export const unitOfWork = (outbox: Outbox = { async put() {} }) => {
  return new UnitOfWork({
    module: DocModuleDef,
    outbox,
    clock: () => AT,
    trace: Trace.fromEvent({ eventId: 'e-0', correlationId: 'c-0' }),
  });
};

export const U = [testUuid(101), testUuid(102), testUuid(103)] as const;
