import type { Command } from '#core/domain/contracts/command';
import type { AnyEventReactionDef } from '#core/domain/contracts/event-reaction-def';
import type { AnyJobDef } from '#core/domain/contracts/job-def';
import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import type {
  AnyUseCaseDef,
  OutputOf,
  UseCaseErrorOf,
} from '#core/domain/contracts/use-case-def';
import type {
  Caller,
  Identified,
  OperationRef,
} from '#core/kernel/caller/caller';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import type { DomainError } from '#core/kernel/errors/error';
import type { Result } from '#core/kernel/result/result';
import type { Trace } from '#core/kernel/trace/trace';
import type { ModuleDeps } from '../context';
import type { EventBus } from '../events/event-bus';
import type { EventEnvelope } from '../events/event-envelope';
import type { JobFromDef, JobReport } from '../job/job-from-def';
import type { ReactionDelivery } from '../reaction/reaction-delivery';
import type { ReactionFromDef } from '../reaction/reaction-from-def';
import { CommandReplay } from '../replay/command-replay';
import type { UseCaseHandler } from '../use-case/use-case-from-def';

/**
 * Класс реализации (D-43): резолвер и модуль-владелец — модуль передаёт
 * себя, наследник проксирует его в `super` (база строит `ref`).
 */
type Ctor<R, M, T> = new (deps: R, module: M) => T;

/**
 * Реализация UC для проверки карты: `handle` — свойство, параметры строго
 * контравариантны, и UC, которому нужен субъект богаче `U`, не пройдёт.
 */
type StrictHandler<D extends AnyUseCaseDef, U extends Identified> = {
  readonly def: D;
  readonly handle: (
    input: unknown,
    caller: Caller<U>,
    trace: Trace,
  ) => Promise<Result<OutputOf<D>, UseCaseErrorOf<D>>>;
};

/**
 * Карта «Def → класс» модуля (API-05): ключ — имя Def, значение — класс
 * реализации именно этого Def. Пропуск реализации, лишний ключ или класс
 * чужого Def — ошибка компиляции. `U` — субъект вызывающего, который даёт
 * приложение: UC, которому нужен субъект богаче, в карту не пройдёт.
 */
export type ModuleMap<
  M extends AnyModuleDef,
  R extends ModuleDeps,
  U extends Identified,
> = {
  readonly useCases: {
    readonly [C in M['useCases'][number] as C['name']]: Ctor<
      R,
      M,
      StrictHandler<C, U>
    >;
  };
  readonly reactions: {
    readonly [E in M['reactions'][number] as E['name']]: Ctor<
      R,
      M,
      ReactionFromDef<E, R>
    >;
  };
  readonly jobs: {
    readonly [J in M['jobs'][number] as J['name']]: Ctor<
      R,
      M,
      JobFromDef<J, R>
    >;
  };
};

/** Та же карта без привязки к конкретному модулю — для обхода в рантайме. */
type RuntimeMap<M, R, U extends Identified> = {
  readonly useCases: Readonly<
    Record<string, Ctor<R, M, UseCaseHandler<AnyUseCaseDef, U>>>
  >;
  readonly reactions: Readonly<
    Record<string, Ctor<R, M, ReactionFromDef<AnyEventReactionDef, ModuleDeps>>>
  >;
  readonly jobs: Readonly<
    Record<string, Ctor<R, M, JobFromDef<AnyJobDef, ModuleDeps>>>
  >;
};

/** Любой модуль DMG — для списка модулей приложения. */
export type AnyModuleFromDef<U extends Identified> = ModuleFromDef<
  AnyModuleDef,
  ModuleDeps,
  U
>;

/**
 * Модуль DMG в рантайме — единственная точка входа в его операции (D-49):
 * UC — `dispatch`, Job — `runJob`, реакции — `subscribe` (шиной) и `react`
 * (одна, мимо `Inbox`). Реализации наружу не раздаются; фасад для других модулей собирает приложение поверх
 * `dispatch`.
 * @see docs/concepts/reading-a-module.md
 */
export class ModuleFromDef<
  M extends AnyModuleDef,
  R extends ModuleDeps,
  U extends Identified,
> {
  /** Реализации UC по имени Def: команда несёт только имя (D-49). */
  private readonly useCases = new Map<
    string,
    UseCaseHandler<AnyUseCaseDef, U>
  >();
  private readonly reactions: ReactionFromDef<
    AnyEventReactionDef,
    ModuleDeps
  >[];
  private readonly jobs = new Map<
    AnyJobDef,
    JobFromDef<AnyJobDef, ModuleDeps>
  >();
  private readonly bus: EventBus;
  private readonly replay: CommandReplay;

  /**
   * `map` типизирован дважды: `ModuleMap` проверяет полноту по Def,
   * `RuntimeMap` даёт обход значений без утверждений типов.
   */
  constructor(
    readonly def: M,
    map: ModuleMap<M, R, U> & RuntimeMap<M, R, U>,
    deps: R,
  ) {
    assertUniqueNames(def);
    for (const Impl of Object.values(map.useCases)) {
      const uc = new Impl(deps, def);
      this.useCases.set(uc.def.name, uc);
    }
    this.reactions = Object.values(map.reactions).map(
      (Er) => new Er(deps, def),
    );
    for (const J of Object.values(map.jobs)) {
      const job = new J(deps, def);
      this.jobs.set(job.def, job);
    }
    this.bus = deps.app.bus;
    this.replay = new CommandReplay(def.name, deps.app);
  }

  /**
   * Исполнение команды: UC — по имени из команды; повтор отсеивает
   * `CommandReplay`. При стёртом типе неизвестный UC — `OPERATION_NOT_FOUND`:
   * это ответ клиенту другой версии, а не ошибка сборки.
   * @see docs/concepts/uc-path.md
   */
  dispatch<D extends M['useCases'][number]>(
    command: Command<D>,
    caller: Caller<U>,
    trace: Trace,
  ): Promise<Result<OutputOf<D>, UseCaseErrorOf<D>>> {
    const uc = this.useCases.get(command.uc);
    if (uc === undefined || !answers(uc, command)) {
      return Promise.resolve(
        CoreErrors.OPERATION_NOT_FOUND.err({
          module: this.def.name,
          uc: command.uc,
        }),
      );
    }
    return this.replay.run(uc.def, command, caller, trace, () =>
      uc.handle(command.input, caller, trace),
    );
  }

  /**
   * Прогон Job модуля со следом вызывающего (`Trace.forJob`). Job другого
   * модуля — ошибка компиляции, при стёртом типе — исключение сборки.
   */
  runJob(
    def: M['jobs'][number],
    trace: Trace,
  ): Promise<Result<JobReport, DomainError>> {
    const job = this.jobs.get(def);
    if (job === undefined) {
      return Promise.reject(
        new Error(`Job ${def.name} не реализован в модуле ${this.def.name}`),
      );
    }
    return job.handle(trace);
  }

  /** Реакции модуля на событие с этим именем — в порядке подписки. */
  reactionsTo(event: string): readonly OperationRef[] {
    return this.reactions
      .filter((er) => er.listensTo(event))
      .map((er) => er.ref);
  }

  /**
   * Одна реакция мимо `Inbox` (`ReactionFromDef.handleUnclaimed`). Нет такой
   * реакции на это событие — исключение, как у `runJob`.
   */
  react(
    reaction: OperationRef,
    envelope: EventEnvelope,
  ): Promise<Result<void, DomainError>> {
    const target = this.reactions.find(
      (er) => er.ref.name === reaction.name && er.listensTo(envelope.name),
    );
    if (target === undefined || reaction.kind !== 'eventReaction') {
      return Promise.reject(noReaction(reaction, envelope));
    }
    return target.handleUnclaimed(envelope);
  }

  /** Подписывает реакции модуля на шину приложения; возвращает отписку. */
  subscribe(delivery?: ReactionDelivery): () => void {
    const offs = this.reactions.map((er) => er.subscribe(this.bus, delivery));
    return () => {
      for (const off of offs) off();
    };
  }
}

/** Отказ «позвали то, чего в приложении нет» — ошибка вызывающего. */
export function noReaction(
  reaction: OperationRef,
  envelope: EventEnvelope,
): Error {
  return new Error(
    `Реакции ${reaction.module}.${reaction.name} на событие ${envelope.name} в приложении нет`,
  );
}

/**
 * Осознанное сужение типа: имя Def — ключ карты, уникальность имён UC
 * проверена при сборке (`assertUniqueNames`), поэтому реализация с именем
 * `uc` команды и есть реализация её Def `D`.
 */
function answers<D extends AnyUseCaseDef, U extends Identified>(
  uc: UseCaseHandler<AnyUseCaseDef, U>,
  command: Command<D>,
): uc is UseCaseHandler<D, U> {
  return uc.def.name === command.uc;
}

/**
 * Команда находит UC по имени (D-49): дубль имени в Def модуля — ошибка
 * сборки, иначе один UC молча заслонит другой.
 */
function assertUniqueNames(def: AnyModuleDef): void {
  const seen = new Set<string>();
  for (const uc of def.useCases) {
    if (seen.has(uc.name)) {
      throw new Error(`Имя UC ${uc.name} повторяется в модуле ${def.name}`);
    }
    seen.add(uc.name);
  }
}
