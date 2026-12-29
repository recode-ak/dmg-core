import * as v from 'valibot';
import type { StateOf } from '../domain/aggregate/aggregate.types';
import type { AnyAggregateDef } from '../domain/aggregate/aggregate-def.types';
import type { PersonCaller } from '../kernel/caller/caller';
import type { Identified } from '../kernel/caller/caller.types';
import { F } from '../kernel/fields/fields';
import type { Timestamp } from '../kernel/time/timestamp';
import { testParts } from './app-context';
import { AwaitingBus } from './awaiting-bus';
import type { LogRecord } from './memory-logger';
import { testUuid } from './test-uuid';
import type {
  WorldPerson,
  WorldPorts,
  WorldSpec,
  WorldTimeExpr,
  WorldWaiter,
} from './test-world.types';

export type {
  WorldPerson,
  WorldPorts,
  WorldSpec,
  WorldTimeExpr,
  WorldWaiter,
} from './test-world.types';

/** Больше кругов «шина → ожидающие» — цепочка не кончается: дефект мира. */
const MAX_ROUNDS = 100;

const UNIT_MS: Readonly<Record<string, number>> = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};
const TIME = /^T(?:([+-])(\d+)([smhd]))?$/;

/**
 * uuid всех `persons` от `personUuid`, по ключу. Без функции — `undefined`:
 * uuid человека — `testUuid(key)`.
 */
function productUuids<P>(spec: {
  readonly persons?: Readonly<Record<string, P>>;
  personUuid?(key: string, data: P): string;
}): ReadonlyMap<string, string> | undefined {
  if (spec.personUuid === undefined) return undefined;
  const uuids = new Map<string, string>();
  const owners = new Map<string, string>();
  for (const [key, data] of Object.entries(spec.persons ?? {})) {
    const given = spec.personUuid(key, data);
    // Строчными, как отдаёт `F.uuid`: иначе `as()` и `rows()` разойдутся
    const parsed = v.safeParse(F.uuid('человека'), given);
    if (!parsed.success) {
      throw new Error(
        `TestWorld: personUuid человека «${key}» вернул не uuid: ${JSON.stringify(given)}`,
      );
    }
    const uuid = parsed.output;
    const owner = owners.get(uuid);
    if (owner !== undefined) {
      throw new Error(
        `TestWorld: один uuid ${uuid} у людей «${owner}» и «${key}»`,
      );
    }
    owners.set(uuid, key);
    uuids.set(key, uuid);
  }
  return uuids;
}

/**
 * Мир тестов сценария над сборкой продукта (D-136): порты из частей
 * `testAppContext` (часы с `setNow`, `MemoryLogger`) и шина `AwaitingBus`;
 * `settled()` ждёт, пока реакции и ожидающие слоя осели; повторы реакций идут
 * без пауз только у сборки с `mode: 'test'`. Люди —
 * по ключу, `Caller` — резолвером продукта; сев — снимками по схеме Def.
 * Тест UC — `testAppContext`, сценарий через модули — мир.
 * @see docs/reference/testing.md
 */
export class TestWorld<A, P = never, U extends Identified = Identified> {
  readonly bus: AwaitingBus;
  readonly logs: readonly LogRecord[];
  readonly now: () => Timestamp;
  readonly setNow: (at: Timestamp) => void;
  /**
   * Регистрации ожидающих: обход `Set` видит добавленных во время обхода и
   * пропускает снятых, кто ещё не звался. Обёртка — один `fn` дважды даёт
   * две регистрации.
   */
  private readonly waiters = new Set<{ readonly run: WorldWaiter }>();
  private stopReactions: (() => void) | (() => Promise<void>) | undefined;
  /** Остановка из `start`: повтор `stop()` ждёт её же. */
  private stopping: Promise<void> = Promise.resolve();

  private constructor(
    /** Сборка продукта. */
    readonly app: A,
    private readonly spec: WorldSpec<A, P, U, TestWorld<A, P>>,
    private readonly at: Timestamp,
    private readonly uuids: ReadonlyMap<string, string> | undefined,
    ports: WorldPorts,
    parts: ReturnType<typeof testParts>,
  ) {
    this.bus = ports.bus;
    this.logs = parts.logs;
    this.now = parts.clock;
    this.setNow = parts.setNow;
  }

  /** Сборка → сев → запуск реакций. Ошибка конфигурации — исключение. */
  static async create<A, P = never, U extends Identified = Identified>(
    spec: WorldSpec<A, P, U, TestWorld<A, P>>,
  ): Promise<TestWorld<A, P, U>> {
    // До сборки: неверный uuid — отказ при создании, а не посреди сценария
    const uuids = productUuids(spec);
    const parts = testParts(spec.at);
    const ports: WorldPorts = {
      bus: new AwaitingBus(),
      logger: parts.logger,
      clock: parts.clock,
    };
    const world = new TestWorld(
      spec.app(ports),
      spec,
      parts.clock(),
      uuids,
      ports,
      parts,
    );
    await spec.seed?.(world);
    world.stopReactions = spec.start?.(world.app);
    return world;
  }

  /** Человек по ключу; ключ вне `persons` — исключение. */
  person(key: string): WorldPerson<P> {
    const persons = this.spec.persons ?? {};
    if (!Object.hasOwn(persons, key)) {
      throw new Error(`TestWorld: человека «${key}» нет в persons`);
    }
    const uuid = this.uuids === undefined ? testUuid(key) : this.uuids.get(key);
    if (uuid === undefined) {
      throw new Error(
        `TestWorld: человека «${key}» не было в persons при create()`,
      );
    }
    return { key, uuid, data: persons[key] as P };
  }

  /** `Caller` человека резолвером продукта; без `caller` — исключение. */
  async as(key: string): Promise<PersonCaller<U>> {
    const { uuid } = this.person(key);
    if (this.spec.caller === undefined) {
      throw new Error('TestWorld: as() без caller — резолвер не передан');
    }
    return this.spec.caller(this.app, uuid);
  }

  /**
   * Снимки сева, сверенные схемой state Def; не прошёл — исключение с
   * именем Def и номером снимка. Записывает их продукт.
   */
  rows<D extends AnyAggregateDef>(
    def: D,
    states: readonly StateOf<D>[],
  ): StateOf<D>[] {
    return states.map((state, i) => {
      const parsed = v.safeParse(def.state, state);
      if (!parsed.success) {
        const issues = parsed.issues
          .map((issue) => `${v.getDotPath(issue) ?? '.'}: ${issue.message}`)
          .join('; ');
        throw new Error(
          `${def.name}: снимок ${i} не проходит схему state — ${issues}`,
        );
      }
      return parsed.output as StateOf<D>;
    });
  }

  /**
   * Момент от опоры: `'T'`, `'T±<n><s|m|h|d>'`; опечатка — ошибка `tsc`
   * (`WorldTimeExpr`), значение мимо типа — исключение.
   */
  time(expr: WorldTimeExpr): Timestamp {
    const match = TIME.exec(expr);
    if (match === null) {
      throw new Error(
        `TestWorld.time: «${expr}» — ждём 'T' или 'T±<n><s|m|h|d>'`,
      );
    }
    const [, sign, amount, unit] = match;
    if (sign === undefined) return this.at;
    const offset = Number(amount) * (UNIT_MS[unit as string] as number);
    return sign === '-' ? this.at - offset : this.at + offset;
  }

  /**
   * Ожидающий слоя (беседы, уведомления): `settled()` зовёт его по кругу.
   * Возвращает отписку этой регистрации; повтор — без ошибки. Добавленный
   * во время круга зовётся в том же круге: ожидающий, который в каждом вызове
   * регистрирует нового (или себя заново после отписки), круг не кончит.
   */
  awaiting(waiter: WorldWaiter): () => void {
    const entry = { run: waiter };
    this.waiters.add(entry);
    return () => {
      this.waiters.delete(entry);
    };
  }

  /**
   * Ждёт, пока мир осел: доставка шины, затем ожидающие по порядку
   * регистрации; повтор, пока ожидающие порождают доставки. Бросок
   * подписчика или ожидающего — бросок; отказ реакции — не бросок, а строка
   * лога. Больше 100 кругов — исключение.
   */
  async settled(): Promise<void> {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      await this.bus.delivered();
      for (const entry of this.waiters) await entry.run();
      if (this.bus.idle) return;
    }
    throw new Error(`TestWorld: мир не оседает за ${MAX_ROUNDS} кругов`);
  }

  /**
   * Останавливает сборку остановкой из `start` и ждёт её (задания — до конца
   * идущих прогонов, D-149); повтор — то же ожидание. Реакции на свои события
   * остановка ждёт, если `start` возвращает отписку `ApiApp.subscribe()`;
   * прочих подписчиков — `settled()`.
   */
  stop(): Promise<void> {
    const stop = this.stopReactions;
    this.stopReactions = undefined;
    if (stop !== undefined)
      this.stopping = new Promise<void>((resolve) => resolve(stop()));
    return this.stopping;
  }
}
