import type * as v from 'valibot';
import type { AnyAggregateDef } from '#core/domain/aggregate/aggregate-def';
import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import type { AnyEventDef, DomainEvent } from '#core/domain/events/event-def';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import type { ErrorOf } from '#core/kernel/errors/error-def';
import { ok, type Result } from '#core/kernel/result/result';
import type { Trace } from '#core/kernel/trace/trace';
import type { Clock } from '../context';
import type { EventEnvelope, PublishedEvent } from '../events/event-envelope';
import type { Outbox } from '../events/outbox';
import { type FieldChange, FieldDiff } from '../oplog/field-diff';
import type { RedactedChange } from '../oplog/operation-record';
import { DeclaredSet } from './declared-set';
import {
  type ModuleStore,
  type Repository,
  ServiceUnavailable,
  type StoredRepository,
  VersionConflict,
} from './repository';

/**
 * Что UoW нужно от агрегата: идентификатор, версии, события, отметка записи.
 * `baselineState` и `currentState` — для патча в логе (D-86); без
 * `currentState` патча нет. Читать их вне UoW запрещает lint DOM-17.
 */
export type Committable = {
  readonly uuid: string;
  readonly version: number;
  readonly storedVersion: number | undefined;
  readonly baselineState?: object | undefined;
  readonly currentState?: object;
  pullEvents(): readonly DomainEvent[];
  markStored(): void;
};

/**
 * Запись агрегата фиксацией (D-73): версия до (`null` — создан) и после.
 * Идёт в лог операций — по ней видно, что изменила операция.
 */
export type AggregateWrite = {
  readonly aggregate: string;
  readonly uuid: string;
  readonly from: number | null;
  readonly to: number;
  /** Изменённые поля; нет — агрегат без state или сбой расчёта. */
  readonly changes?: readonly (FieldChange | RedactedChange)[];
};

/** Ошибка фиксации: запись изменили параллельно. */
export type CommitError = ErrorOf<typeof CoreErrors.VERSION_CONFLICT>;

export type UnitOfWorkContext = {
  /** Куда уходят конверты записанных агрегатов (D-47). */
  readonly outbox: Outbox;
  readonly clock: Clock;
  readonly trace: Trace;
  /** Заявленные события операции; без поля проверка не выполняется. */
  readonly emits?: readonly AnyEventDef[];
  /** Модуль операции (D-28): UoW меняет только его агрегаты (MAN-13). */
  readonly module: Pick<AnyModuleDef, 'name' | 'aggregates'>;
  /** Агрегаты, которые операции разрешено менять; без поля — любые. */
  readonly touches?: readonly AnyAggregateDef[];
  /**
   * Операция только читает (query UC, MAN-14): регистрация — исключение, и в
   * production — на этом держится «только чтение» заместителя (D-175).
   */
  readonly readOnly?: boolean;
  /** Что делать с расхождением с контрактом; по умолчанию — `throw`. */
  readonly onViolation?: (message: string) => void;
  /** Куда сообщить о сбое расчёта патча записи; без поля — молча. */
  readonly warn?: (message: string) => void;
  /**
   * Куда сообщить о сбое `Outbox` после записи в базу; без поля —
   * исключение.
   */
  readonly error?: (message: string, error: unknown) => void;
};

type Entry = {
  readonly ar: Committable;
  readonly aggregate: string;
  /** Схема state — по ней патч скрывает помеченные поля. */
  readonly state: v.GenericSchema;
  readonly save: () => Promise<void>;
  /** База модуля репозитория и подготовка записи в неё; нет — без базы. */
  readonly base: Base | undefined;
};

type Base = {
  readonly store: ModuleStore;
  readonly writeOf: () => unknown;
};

/**
 * Единица работы одной операции (D-15): пишет зарегистрированные агрегаты с
 * новой версией (без изменений — пропуск, D-135) и отдаёт их события в
 * outbox. Репозитории в базе модуля (`StoredRepository`) — одним
 * `store.commit`, целиком или никак; без базы — по одному `save`, отката нет:
 * JSON-хранилище не атомарно.
 */
export class UnitOfWork {
  private readonly entries: Entry[] = [];
  private readonly sent: PublishedEvent[] = [];
  private readonly written: AggregateWrite[] = [];
  /** Агрегаты своего модуля (MAN-13) — по ссылке. */
  private readonly own: DeclaredSet<AnyAggregateDef>;
  /** Заявленные `touches` — по ссылке; без поля — любые. */
  private readonly touches: DeclaredSet<AnyAggregateDef>;
  /** Имена заявленных `emits`; без поля — любые. */
  private readonly emits: DeclaredSet<string>;

  constructor(private readonly ctx: UnitOfWorkContext) {
    const { module, touches, emits, onViolation } = ctx;
    this.own = new DeclaredSet(module.aggregates, onViolation);
    this.touches = new DeclaredSet(touches, onViolation);
    this.emits = new DeclaredSet(
      emits?.map((e) => e.name),
      onViolation,
    );
  }

  register<A extends Committable>(ar: A, repo: Repository<A>): void {
    const { aggregate } = repo;
    if (this.ctx.readOnly === true) {
      throw new Error(
        `UoW: MAN-14: query ничего не пишет, а агрегат ${aggregate.name} отдан на запись`,
      );
    }
    this.own.assert(
      aggregate,
      `UoW: MAN-13: агрегат ${aggregate.name} не из модуля ${this.ctx.module.name}`,
    );
    this.touches.assert(
      aggregate,
      `UoW: агрегат ${aggregate.name} не заявлен в touches`,
    );
    const base = baseOf(ar, repo);
    this.assertSameBase(aggregate.name, base?.store);
    if (this.entries.some((e) => e.ar === ar)) return;
    this.entries.push({
      ar,
      aggregate: repo.aggregate.name,
      state: repo.aggregate.state,
      save: () => repo.save(ar),
      base,
    });
  }

  /**
   * Все агрегаты фиксации — в одной базе или все без базы. Иначе атомарной
   * записи нет — исключение и в production, мимо `onViolation`.
   */
  private assertSameBase(name: string, store: ModuleStore | undefined): void {
    const [first] = this.entries;
    if (first === undefined) return;
    const known = first.base?.store;
    if (known === store) return;
    const tail = 'одной фиксацией их не записать';
    if (known !== undefined && store !== undefined) {
      throw new Error(
        `UoW: агрегаты ${first.aggregate} и ${name} — в разных базах: ${tail}`,
      );
    }
    const [inside, outside] =
      known === undefined ? [name, first.aggregate] : [first.aggregate, name];
    throw new Error(
      `UoW: агрегат ${inside} — в базе модуля, ${outside} — нет: ${tail}`,
    );
  }

  /**
   * Порядок (D-15): сверка событий с `emits` → запись агрегатов в порядке
   * регистрации → события записанных одной партией в outbox. `Ok` —
   * события из `published`; записанное до сбоя видно в `writes` и там же.
   * После сбоя не повторять: события у агрегатов уже забраны, повтор записал
   * бы состояние без них. Повторяют операцию целиком.
   * @see docs/concepts/aggregate-lifecycle.md
   * @see src/app/uow/unit-of-work.test.ts
   * @see src/app/uow/unit-of-work.store.test.ts
   */
  async commit(): Promise<Result<readonly PublishedEvent[], CommitError>> {
    const batches = this.entries.map(({ ar }) =>
      ar.pullEvents().map((event) => this.envelope(event, ar.uuid)),
    );
    for (const { name } of batches.flat()) {
      this.emits.assert(name, `UoW: событие ${name} не заявлено в emits`);
    }
    const store = this.entries[0]?.base?.store;
    return store === undefined
      ? this.commitOneByOne(batches)
      : this.commitToStore(store, batches.flat());
  }

  private async commitToStore(
    store: ModuleStore,
    events: readonly EventEnvelope[],
  ): Promise<Result<readonly PublishedEvent[], CommitError>> {
    const changed = this.entries.filter(
      ({ ar }) => ar.storedVersion !== ar.version,
    );
    const writes = changed.map(({ base }) => base?.writeOf());
    if (writes.length === 0 && events.length === 0) return ok(this.published);
    try {
      await store.commit(writes, events);
    } catch (error) {
      if (!(error instanceof VersionConflict)) throw error;
      return conflictOf(error);
    }
    for (const entry of changed) {
      this.remember(entry, entry.ar.storedVersion ?? null);
    }
    this.markPublished(events);
    await this.putStored(events);
    return ok(this.published);
  }

  /** События уже в базе: сбой `Outbox` записанного не отменяет. */
  private async putStored(events: readonly EventEnvelope[]): Promise<void> {
    if (events.length === 0) return;
    try {
      await this.put(events);
    } catch (error) {
      if (this.ctx.error === undefined) throw error;
      const names = events.map((e) => e.name).join(', ');
      this.ctx.error(
        `UoW: записано, но outbox не принял события: ${names}`,
        error,
      );
    }
  }

  private async commitOneByOne(
    batches: readonly (readonly EventEnvelope[])[],
  ): Promise<Result<readonly PublishedEvent[], CommitError>> {
    let done = 0;
    try {
      for (const entry of this.entries) {
        const { ar } = entry;
        // Загружен и не менялся — писать нечего (D-135): версия не
        // сдвинулась, событий у него нет. Созданный пишется всегда.
        if (ar.storedVersion === ar.version) {
          done++;
          continue;
        }
        const from = ar.storedVersion ?? null;
        await entry.save();
        this.remember(entry, from);
        done++;
      }
    } catch (error) {
      const stored = batches.slice(0, done).flat();
      if (!(error instanceof VersionConflict)) {
        await this.send(stored).catch((outboxError: unknown) => {
          throw withOutboxFailure(error, outboxError);
        });
        throw error;
      }
      await this.send(stored);
      return conflictOf(error);
    }
    await this.send(batches.flat());
    return ok(this.published);
  }

  /**
   * События записанных агрегатов, в том числе до сбоя фиксации: с базой — с
   * момента записи, без базы — принятые outbox'ом.
   */
  get published(): readonly PublishedEvent[] {
    return [...this.sent];
  }

  /** Записанные агрегаты (в том числе до сбоя фиксации), D-73. */
  get writes(): readonly AggregateWrite[] {
    return [...this.written];
  }

  /** Агрегат записан: патч, отметка записи и строка `writes`. */
  private remember(entry: Entry, from: number | null): void {
    const { ar, aggregate } = entry;
    // Патч — до markStored: он переносит baselineState на currentState.
    const changes = this.changesOf(entry);
    ar.markStored();
    this.written.push({
      aggregate,
      uuid: ar.uuid,
      from,
      to: ar.version,
      ...(changes === undefined ? {} : { changes }),
    });
  }

  private changesOf({
    ar,
    aggregate,
    state,
  }: Entry): AggregateWrite['changes'] {
    try {
      const current = ar.currentState;
      if (current === undefined) return undefined;
      return new FieldDiff(state).between(ar.baselineState, current);
    } catch (error) {
      this.ctx.warn?.(
        `UoW: патч записи ${aggregate} ${ar.uuid} не рассчитан — ${messageOf(error)}`,
      );
      return undefined;
    }
  }

  private async send(envelopes: readonly EventEnvelope[]): Promise<void> {
    if (envelopes.length === 0) return;
    await this.put(envelopes);
    this.markPublished(envelopes);
  }

  /**
   * `outbox.put`: агрегаты уже записаны, поэтому потеря событий не уходит
   * отказом `ServiceUnavailable` — только обычным `Error` (D-180).
   */
  private async put(envelopes: readonly EventEnvelope[]): Promise<void> {
    try {
      await this.ctx.outbox.put(envelopes);
    } catch (error) {
      if (!(error instanceof ServiceUnavailable)) throw error;
      throw new Error(`UoW: outbox не принял события: ${error.message}`, {
        cause: error,
      });
    }
  }

  private markPublished(envelopes: readonly EventEnvelope[]): void {
    for (const { name, eventId } of envelopes)
      this.sent.push({ name, eventId });
  }

  private envelope(event: DomainEvent, aggregateId: string): EventEnvelope {
    return {
      ...event,
      eventId: crypto.randomUUID(),
      occurredAt: this.ctx.clock(),
      aggregateId,
      ...this.ctx.trace.toEnvelope(),
    };
  }
}

function conflictOf(error: VersionConflict) {
  return CoreErrors.VERSION_CONFLICT.err({
    aggregate: error.aggregate.name,
    uuid: error.uuid,
  });
}

/**
 * База репозитория; репозиторий без неё — `undefined`. Только `store` или
 * только `writeOf` — исключение.
 */
function baseOf<A>(ar: A, repo: Repository<A>): Base | undefined {
  const stored = repo as Partial<StoredRepository<A>>;
  const { store, writeOf } = stored;
  if (store === undefined && writeOf === undefined) return undefined;
  if (store === undefined || writeOf === undefined) {
    throw new Error(
      `UoW: репозиторий ${repo.aggregate.name}: нужны оба, store и writeOf`,
    );
  }
  return { store, writeOf: () => writeOf.call(repo, ar) };
}

/**
 * Исходное исключение сохранения со сбоем outbox после него: сбой outbox —
 * в `cause`, если он свободен; иначе и у `ServiceUnavailable` (события
 * потеряны, D-180) — `AggregateError` из обоих.
 */
function withOutboxFailure(error: unknown, outboxError: unknown): unknown {
  if (
    error instanceof Error &&
    !(error instanceof ServiceUnavailable) &&
    error.cause === undefined
  ) {
    error.cause = outboxError;
    return error;
  }
  return new AggregateError(
    [error, outboxError],
    `UoW: сбой сохранения (${messageOf(error)}), затем сбой outbox (${messageOf(outboxError)})`,
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
