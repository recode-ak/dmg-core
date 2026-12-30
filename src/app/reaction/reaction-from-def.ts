import type { AnyEventReactionDef } from '#core/domain/contracts/event-reaction-def';
import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import { SystemCaller } from '#core/kernel/caller/caller';
import type { DomainError } from '#core/kernel/errors/error';
import { serializeError } from '#core/kernel/errors/serialize-error';
import { ok, type Result } from '#core/kernel/result/result';
import { Trace } from '#core/kernel/trace/trace';
import type { ModuleDeps } from '../context';
import type { EventBus } from '../events/event-bus';
import type { EnvelopeOf } from '../events/event-envelope';
import type { Delivery } from '../events/inbox';
import { OperationFromDef } from '../operation/operation-from-def';
import { runLogged } from '../system/run-logged';
import type { UnitOfWork } from '../uow/unit-of-work';
import { ReactionDelivery } from './reaction-delivery';

/** Конверт любого события, на которое подписана реакция. */
export type ReactionEnvelopeOf<D extends AnyEventReactionDef> = EnvelopeOf<
  D['on'][number]
>;

/** Доставка в `Inbox` на все попытки. */
type Claim = {
  readonly delivery: Delivery;
  held: boolean;
  /** `claim` бросал: заняла ли доставку эта же подписка, неизвестно. */
  doubtful: boolean;
  /** Причины отказов, уже попавшие в лог. */
  readonly causes: Set<string>;
};

/**
 * Реализация ER по Def (API-05). Наследник пишет `react`: загрузить, вызвать
 * домен или UC, `uow.register`; фиксацию, лог и перехват исключений делает
 * база. Вызывающий — `SystemCaller` без человека, причина — событие.
 * @see docs/concepts/aggregate-lifecycle.md
 * @see docs/guides/event-reaction.md
 */
export abstract class ReactionFromDef<
  D extends AnyEventReactionDef,
  R extends ModuleDeps,
> extends OperationFromDef<D, R> {
  /**
   * Причины в логе для идущей попытки — по событию, а не аргументом:
   * переопределённый `handleUnclaimed` потерял бы его.
   */
  private readonly causes = new WeakMap<object, Set<string>>();

  /**
   * `module` — Def модуля-владельца (передаёт `ModuleFromDef`); ER не из
   * его `reactions` — исключение.
   */
  constructor(def: D, resolve: R, module: AnyModuleDef) {
    super(def, resolve, module, 'eventReaction');
  }

  protected abstract react(
    event: ReactionEnvelopeOf<D>,
    uow: UnitOfWork,
    caller: SystemCaller,
    trace: Trace,
  ): Promise<Result<void, DomainError>>;

  /**
   * Реакция на событие и запись в лог операций; доставка — через `app.inbox`
   * (D-47): повтор того же `eventId` отбрасывается (`Ok`, без записи в лог).
   * Одна попытка: временный отказ повторяет подписка на шину (`subscribe`).
   * @see docs/concepts/aggregate-lifecycle.md
   * @see src/app/reaction/reaction-from-def.test.ts
   */
  async handle(
    event: ReactionEnvelopeOf<D>,
  ): Promise<Result<void, DomainError>> {
    const claim = this.claimOf(event);
    const res = await this.attempt(event, claim);
    if (!res.ok) await this.release(claim);
    return res;
  }

  /** Занимает доставку, если ещё не занята, и исполняет реакцию. */
  private async attempt(
    event: ReactionEnvelopeOf<D>,
    claim: Claim,
  ): Promise<Result<void, DomainError>> {
    const { app } = this.resolve;
    if (!claim.held) {
      let fresh: boolean;
      try {
        fresh = await app.inbox.claim(claim.delivery);
      } catch (error) {
        claim.doubtful = true;
        return this.failed(event, error, claim);
      }
      // Прежний `claim` бросил, но занять мог: это не повтор доставки.
      if (!fresh && !claim.doubtful) {
        app.logger.debug(
          this.def.name,
          `Повтор доставки ${event.eventId} отброшен`,
        );
        return ok();
      }
      claim.held = true;
    }
    // Через `handleUnclaimed`: наследник оборачивает в нём реакцию замком.
    this.causes.set(event, claim.causes);
    try {
      return await this.handleUnclaimed(event);
    } catch (error) {
      return await this.failed(event, error, claim);
    } finally {
      this.causes.delete(event);
    }
  }

  /** Отказ попытки, бросившей мимо `react`: лог и запись — как у реакции. */
  private failed(
    event: ReactionEnvelopeOf<D>,
    error: unknown,
    { causes }: Claim,
  ): Promise<Result<void, DomainError>> {
    const thrown = async () => {
      throw error;
    };
    return this.execute(event, thrown, causes);
  }

  private claimOf({ eventId }: ReactionEnvelopeOf<D>): Claim {
    return {
      delivery: { reaction: this.ref, eventId },
      held: false,
      doubtful: false,
      causes: new Set(),
    };
  }

  /**
   * То же, что `handle`, но без `Inbox`: повтор того же `eventId` исполняется
   * снова. Для того, кто сам помнит пройденное (читатель шины, `ApiApp.react`).
   * Через него идёт и `handle`, и каждая попытка подписки: переопределение
   * оборачивает реакцию целиком.
   */
  handleUnclaimed(
    event: ReactionEnvelopeOf<D>,
  ): Promise<Result<void, DomainError>> {
    return this.execute(event, (uow, caller, trace) =>
      this.react(event, uow, caller, trace),
    );
  }

  /** `body` — шаг реакции; фиксация после `Ok` и лог — здесь. */
  private execute(
    event: ReactionEnvelopeOf<D>,
    body: (
      uow: UnitOfWork,
      caller: SystemCaller,
      trace: Trace,
    ) => Promise<Result<void, DomainError>>,
    causes = this.causes.get(event),
  ): Promise<Result<void, DomainError>> {
    const { app } = this.resolve;
    const caller = new SystemCaller(this.ref);
    const trace = Trace.fromEvent(event);
    return this.journal({ input: event, caller, trace }, (run) =>
      runLogged(
        app,
        this.def.name,
        async () => {
          const uow = run.track(this.createUow(trace));
          const res = await body(uow, caller, trace);
          if (!res.ok) return res;
          const committed = await uow.commit();
          return committed.ok ? ok() : committed;
        },
        causes,
      ),
    );
  }

  private async release({ delivery, held }: Claim): Promise<void> {
    if (!held) return;
    const { app } = this.resolve;
    try {
      await app.inbox.release(delivery);
    } catch (error) {
      app.logger.error(
        this.def.name,
        `Не удалось снять доставку ${delivery.eventId}`,
        serializeError(error),
      );
    }
  }

  /** Слушает ли реакция событие с этим именем. */
  listensTo(event: string): boolean {
    return this.def.on.some((def) => def.name === event);
  }

  /**
   * Подписка на все события `on` с признаком «реакция»; возвращает отписку.
   * Порядок и повторы — у `delivery`; доставка в `Inbox` занимается один раз
   * на все попытки.
   */
  subscribe(
    bus: EventBus,
    delivery: ReactionDelivery = new ReactionDelivery(this.resolve.app),
  ): () => void {
    // Аннотация сохраняет тип элемента: `.map` по дженерику `D['on']`
    // расширил бы его до ограничения `AnyEventDef`.
    const on: readonly D['on'][number][] = this.def.on;
    const offs = on.map((def) =>
      bus.subscribe(
        def,
        (event) => {
          const claim = this.claimOf(event);
          return delivery.run(this.ref, event, {
            attempt: () => this.attempt(event, claim),
            abandon: () => this.release(claim),
          });
        },
        'reaction',
      ),
    );
    return () => {
      for (const off of offs) off();
    };
  }
}
