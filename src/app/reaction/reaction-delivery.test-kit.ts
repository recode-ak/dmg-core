// Доски и реакции на их события над тремя хранилищами — для тестов доставки
// реакций: конфликт версий, сбой, остановка, падение процесса.
import { join } from 'node:path';
import * as v from 'valibot';
import { Aggregate } from '#core/domain/aggregate/aggregate';
import { AggregateDef } from '#core/domain/aggregate/aggregate-def';
import {
  type AnyEventReactionDef,
  EventReactionDef,
} from '#core/domain/contracts/event-reaction-def';
import {
  type AnyModuleDef,
  ModuleDef,
} from '#core/domain/contracts/module-def';
import { type AnyEventDef, EventDef } from '#core/domain/events/event-def';
import type { DomainError } from '#core/kernel/errors/error';
import { ErrorDef } from '#core/kernel/errors/error-def';
import { BaseEntityFields, F } from '#core/kernel/fields/fields';
import { ok, type Result } from '#core/kernel/result/result';
import { Trace } from '#core/kernel/trace/trace';
import { MemoryLogger } from '#core/testing/memory-logger';
import { MemoryOperationLog } from '#core/testing/memory-operation-log';
import { SettlingBus } from '#core/testing/settling-bus';
import { testUuid } from '#core/testing/test-uuid';
import { ApiApp } from '../api-app/api-app';
import type { AppContext, AppMode, ModuleDeps } from '../context';
import type { EventEnvelope } from '../events/event-envelope';
import { InProcEventBus } from '../events/in-proc-event-bus';
import { type Delivery, type Inbox, InProcInbox } from '../events/inbox';
import { InProcOutbox } from '../events/outbox';
import type { ModuleFacades } from '../facade/module-facades';
import { ModuleFromDef } from '../module/module-from-def';
import { InProcReplayStore } from '../replay/replay-store';
import {
  type SqliteColumns,
  SqliteRepository,
} from '../sqlite/sqlite-repository';
import { SqliteStore } from '../sqlite/sqlite-store';
import { JsonFile } from '../storage/json-file';
import { type StoredRecord, VersionedRepository } from '../uow/repository';
import { UnitOfWork } from '../uow/unit-of-work';
import { ReactionFromDef } from './reaction-from-def';

export const AT = Date.UTC(2026, 11, 30);

export const BoardEvents = EventDef.define('club.board', {
  opened: {
    label: 'Открыта',
    description: 'Доска открыта.',
    payload: v.object({ boardId: F.uuid('доски') }),
  },
  noted: {
    label: 'Отмечена',
    description: 'На доске отметка.',
    payload: v.object({ boardId: F.uuid('доски'), note: F.string('отметка') }),
  },
});

export const BoardErrors = ErrorDef.define('BOARD', {
  CLOSED: {
    kind: 'conflict',
    label: 'Доска закрыта',
    description: 'Закрытая доска не меняется.',
  },
});

const BoardState = v.object({
  ...BaseEntityFields,
  notes: v.array(F.string('отметка')),
  opened: v.boolean(),
});
type BoardState = v.InferOutput<typeof BoardState>;

export const BoardArDef = AggregateDef.define({
  name: 'board',
  label: 'Доска',
  description: 'Доска клуба.',
  state: BoardState,
  events: BoardEvents,
  errors: BoardErrors,
});

export class BoardAr extends Aggregate<typeof BoardArDef> {
  private constructor(state: BoardState) {
    super(BoardArDef, state);
  }
  static create(uuid: string): BoardAr {
    return new BoardAr({
      ...BoardAr.newState(uuid, AT),
      notes: [],
      opened: false,
    });
  }
  static restore(state: BoardState): BoardAr {
    return new BoardAr(state);
  }
  get notes(): readonly string[] {
    return this.state.notes;
  }
  open(): void {
    this.change(AT, (draft, emit) => {
      draft.opened = true;
      emit(BoardEvents.opened.make({ boardId: this.uuid }));
      return ok();
    });
  }
  /** Повтор той же отметки — без изменений. */
  note(note: string): void {
    if (!this.state.notes.includes(note)) this.add(note);
  }
  /** Повтор добавляет ещё одну: не идемпотентно. */
  add(note: string): void {
    this.change(AT, (draft, emit) => {
      draft.notes.push(note);
      emit(BoardEvents.noted.make({ boardId: this.uuid, note }));
      return ok();
    });
  }
}

export type Boards = {
  repo: {
    readonly aggregate: typeof BoardArDef;
    save(ar: BoardAr): Promise<void>;
    findById(uuid: string): Promise<BoardAr | undefined>;
  };
  /** События в базе; у прочих хранилищ — пусто. */
  events(): Promise<number>;
};

class MemoryBoards extends VersionedRepository<BoardAr> {
  readonly aggregate = BoardArDef;
  private readonly rows = new Map<string, BoardState>();
  async findById(uuid: string) {
    const row = this.rows.get(uuid);
    return row && BoardAr.restore(structuredClone(row));
  }
  protected async stored(uuid: string): Promise<StoredRecord | undefined> {
    return this.rows.get(uuid);
  }
  protected async write(ar: BoardAr) {
    this.rows.set(ar.uuid, ar.snapshot());
  }
}

class JsonBoards extends VersionedRepository<BoardAr> {
  readonly aggregate = BoardArDef;
  private readonly file: JsonFile;
  constructor(path: string) {
    super();
    this.file = new JsonFile(path);
  }
  private async rows() {
    return ((await this.file.read()) ?? []) as BoardState[];
  }
  async findById(uuid: string) {
    const row = (await this.rows()).find((r) => r.uuid === uuid);
    return row && BoardAr.restore(row);
  }
  protected async stored(uuid: string): Promise<StoredRecord | undefined> {
    return (await this.rows()).find((r) => r.uuid === uuid);
  }
  protected async write(ar: BoardAr) {
    const rows = (await this.rows()).filter((r) => r.uuid !== ar.uuid);
    await this.file.write([...rows, ar.snapshot()]);
  }
}

class SqliteBoards extends SqliteRepository<typeof BoardArDef, BoardAr> {
  constructor(store: SqliteStore) {
    super(
      BoardArDef,
      store,
      'CREATE TABLE IF NOT EXISTS "board" (uuid TEXT PRIMARY KEY, version INTEGER NOT NULL, state NOT NULL)',
      BoardAr.restore,
    );
  }
  protected columns(): SqliteColumns {
    return {};
  }
}

export type StoreKind = 'memory' | 'json' | 'sqlite';
export const KINDS: readonly StoreKind[] = ['memory', 'json', 'sqlite'];

const StoreModule = ModuleDef.define({
  name: 'clubStore',
  label: 'Клуб',
  description: 'Модуль базы досок.',
  dependsOn: [],
  aggregates: [BoardArDef],
  useCases: [],
  reactions: [],
  jobs: [],
});

export function boardsOf(kind: StoreKind, dir: string): Boards {
  if (kind === 'memory') {
    return { repo: new MemoryBoards(), events: async () => 0 };
  }
  if (kind === 'json') {
    return {
      repo: new JsonBoards(join(dir, 'boards.json')),
      events: async () => 0,
    };
  }
  const store = new SqliteStore({
    path: join(dir, 'boards.sqlite'),
    modules: [StoreModule],
    clock: () => AT,
  });
  return {
    repo: new SqliteBoards(store),
    events: async () => (await store.checkEvents()).checked,
  };
}

/** Шаг реакции: `boards` — хранилище, `call` — номер вызова этой реакции. */
export type Step = (at: {
  readonly event: EventEnvelope;
  readonly uow: UnitOfWork;
  readonly boards: Boards['repo'];
  readonly call: number;
}) => Promise<Result<void, DomainError>>;

export type Reactions = Readonly<
  Record<string, { readonly on: AnyEventDef; readonly step: Step }>
>;

const board = (n: number) => testUuid(n);

/** Реакция «отметить доски»: загрузить, отметить, отдать на запись. */
export const noting =
  (note: string, ...on: readonly number[]): Step =>
  async ({ uow, boards }) => {
    for (const n of on) {
      const ar = await boards.findById(board(n));
      if (ar === undefined) throw new Error(`нет доски ${n}`);
      ar.note(note);
      uow.register(ar, boards);
    }
    return ok();
  };

/** Клуб: шина, хранилище и реакции боевой сборкой. */
export class Club {
  readonly logger = new MemoryLogger();
  readonly oplog = new MemoryOperationLog();
  readonly bus: SettlingBus;
  readonly app: AppContext;
  readonly api: ApiApp<{ readonly uuid: string }>;
  readonly off: ReturnType<ApiApp<{ readonly uuid: string }>['subscribe']>;
  readonly calls: Record<string, number> = {};
  private readonly module: AnyModuleDef;

  constructor(
    readonly boards: Boards,
    reactions: Reactions,
    mode: AppMode = 'test',
    inbox: Inbox = new InProcInbox(),
  ) {
    const clock = () => AT;
    this.bus = new SettlingBus(new InProcEventBus(this.logger));
    this.app = {
      bus: this.bus,
      outbox: new InProcOutbox(this.bus),
      inbox,
      replay: new InProcReplayStore({ clock }),
      clock,
      logger: this.logger,
      mode,
      oplog: this.oplog,
    };
    const defs = Object.entries(reactions).map(
      ([name, { on }]): AnyEventReactionDef =>
        EventReactionDef.define({
          name,
          label: name,
          description: `Реакция ${name}.`,
          on: [on],
          touches: [BoardArDef],
          emits: [BoardEvents.noted],
        }),
    );
    const module = ModuleDef.define({
      name: 'club',
      label: 'Клуб',
      description: 'Клуб досок.',
      dependsOn: [],
      aggregates: [BoardArDef],
      useCases: [],
      reactions: defs,
      jobs: [],
    }) as AnyModuleDef;
    this.module = module;
    const { calls } = this;
    const { repo } = boards;
    const map = Object.fromEntries(
      defs.map((def) => [
        def.name,
        class extends ReactionFromDef<AnyEventReactionDef, ModuleDeps> {
          constructor(deps: ModuleDeps, owner: AnyModuleDef) {
            super(def, deps, owner);
          }
          protected react(event: EventEnvelope, uow: UnitOfWork) {
            const call = (calls[def.name] ?? 0) + 1;
            calls[def.name] = call;
            const step = reactions[def.name]?.step as Step;
            return step({ event, uow, boards: repo, call });
          }
        },
      ]),
    );
    this.api = new ApiApp(this.app, [
      {
        def: module,
        create: (deps: { app: AppContext; facades: ModuleFacades }) =>
          new ModuleFromDef(
            module,
            { useCases: {}, reactions: map, jobs: {} },
            deps,
          ),
      },
    ]);
    this.off = this.api.subscribe();
  }

  /** Доски без событий. */
  async seed(...ns: readonly number[]): Promise<void> {
    for (const n of ns) await this.command((uow) => this.create(uow, n));
  }

  private async create(uow: UnitOfWork, n: number) {
    uow.register(BoardAr.create(board(n)), this.boards.repo);
  }

  /** Команда: `body` под UoW и фиксация. */
  async command(
    body: (uow: UnitOfWork, boards: Boards['repo']) => Promise<void>,
  ) {
    const uow = new UnitOfWork({
      outbox: this.app.outbox,
      clock: this.app.clock,
      trace: Trace.fromRequest({ requestId: 'r-1' }),
      module: this.module,
    });
    await body(uow, this.boards.repo);
    return uow.commit();
  }

  /** Открыть доски одной командой: событие `opened` от каждой. */
  open(...ns: readonly number[]) {
    return this.command(async (uow, boards) => {
      for (const n of ns) {
        const ar = (await boards.findById(board(n))) as BoardAr;
        ar.open();
        uow.register(ar, boards);
      }
    });
  }

  /** Отметка человека на доске. */
  note(n: number, note: string) {
    return this.command(async (uow, boards) => {
      const ar = (await boards.findById(board(n))) as BoardAr;
      ar.note(note);
      uow.register(ar, boards);
    });
  }

  async notes(n: number): Promise<readonly string[]> {
    return (await this.boards.repo.findById(board(n)))?.notes ?? [];
  }

  /** Ошибки лога: текст. */
  get errors(): readonly string[] {
    return this.logger.records
      .filter(({ level }) => level === 'error')
      .map(({ message }) => message);
  }
}

/** Inbox в процессе со счётом вызовов; сбои — по заказу теста. */
export class ProbeInbox implements Inbox {
  private readonly inner = new InProcInbox();
  claims = 0;
  releases = 0;

  constructor(
    private readonly broken: {
      /** Первые столько `claim` заняли доставку и бросили. */
      readonly claim?: number;
      /** `release` бросает. */
      readonly release?: boolean;
    } = {},
  ) {}

  async claim(delivery: Delivery): Promise<boolean> {
    const claimed = await this.inner.claim(delivery);
    if (++this.claims <= (this.broken.claim ?? 0)) throw new Error('inbox');
    return claimed;
  }

  async release(delivery: Delivery): Promise<void> {
    this.releases++;
    if (this.broken.release === true) throw new Error('inbox');
    await this.inner.release(delivery);
  }
}
