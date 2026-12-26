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

/** Конверт любого события, на которое подписана реакция. */
export type ReactionEnvelopeOf<D extends AnyEventReactionDef> = EnvelopeOf<
  D['on'][number]
>;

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
   * @see docs/concepts/aggregate-lifecycle.md
   * @see src/app/reaction/reaction-from-def.test.ts
   */
  async handle(
    event: ReactionEnvelopeOf<D>,
  ): Promise<Result<void, DomainError>> {
    const { app } = this.resolve;
    const delivery = { reaction: this.ref, eventId: event.eventId };
    let claimed: boolean;
    try {
      claimed = await app.inbox.claim(delivery);
    } catch (error) {
      return this.execute(event, async () => {
        throw error;
      });
    }
    if (!claimed) {
      app.logger.debug(
        this.def.name,
        `Повтор доставки ${event.eventId} отброшен`,
      );
      return ok();
    }
    const res = await this.handleUnclaimed(event);
    if (!res.ok) await this.release(delivery);
    return res;
  }

  /**
   * То же, что `handle`, но без `Inbox`: повтор того же `eventId` исполняется
   * снова. Для того, кто сам помнит пройденное (читатель ленты, `ApiApp.react`).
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
  ): Promise<Result<void, DomainError>> {
    const { app } = this.resolve;
    const caller = new SystemCaller(this.ref);
    const trace = Trace.fromEvent(event);
    return this.journal({ input: event, caller, trace }, (run) =>
      runLogged(app, this.def.name, async () => {
        const uow = run.track(this.createUow(trace));
        const res = await body(uow, caller, trace);
        if (!res.ok) return res;
        const committed = await uow.commit();
        return committed.ok ? ok() : committed;
      }),
    );
  }

  private async release(delivery: Delivery): Promise<void> {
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

  /** Подписка на все события `on` с признаком «реакция»; возвращает отписку. */
  subscribe(bus: EventBus): () => void {
    // Аннотация сохраняет тип элемента: `.map` по дженерику `D['on']`
    // расширил бы его до ограничения `AnyEventDef`.
    const on: readonly D['on'][number][] = this.def.on;
    const offs = on.map((def) =>
      bus.subscribe(
        def,
        async (event) => {
          await this.handle(event);
        },
        'reaction',
      ),
    );
    return () => {
      for (const off of offs) off();
    };
  }
}
