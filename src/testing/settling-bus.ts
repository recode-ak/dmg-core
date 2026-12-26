import type { EventBus } from '../app/events/event-bus';
import type { EnvelopeOf, EventEnvelope } from '../app/events/event-envelope';
import type { AnyEventDef } from '../domain/events/event-def';

/**
 * Ожидание покоя над шиной сборки (D-149, R-57): доставку, снимок подписчиков и
 * ошибку обработчика ведёт внутренняя шина, которая зовёт обработчик внутри
 * `publish` (как `InProcEventBus`; отложенную доставку `delivered()` не видит) — над боевой `InProcEventBus`
 * тест ведёт себя как прод (ошибка реакции — в лог), а `delivered()`
 * дожидается запущенных обработчиков, в том числе запущенных обработчиками,
 * и не бросает. `AwaitingBus` — своя доставка в памяти и бросок ошибки.
 * @see docs/reference/testing.md
 */
export class SettlingBus implements EventBus {
  private readonly pending: Promise<unknown>[] = [];

  constructor(private readonly inner: EventBus) {}

  publish(envelope: EventEnvelope): void {
    this.inner.publish(envelope);
  }

  deliver(envelope: EventEnvelope): Promise<void> {
    return this.inner.deliver(envelope);
  }

  subscribe<D extends AnyEventDef>(
    def: D,
    handler: (envelope: EnvelopeOf<D>) => Promise<void>,
    as?: 'reaction',
  ): () => void {
    return this.inner.subscribe(
      def,
      (envelope) => {
        const run = handler(envelope);
        // Исход разбирает внутренняя шина; ожиданию нужен только конец.
        this.pending.push(run.catch(() => {}));
        return run;
      },
      as,
    );
  }

  /** Нет обработчиков, которых `delivered()` ещё не дождалась. */
  get idle(): boolean {
    return this.pending.length === 0;
  }

  /** Дожидается всех запущенных обработчиков, пока появляются новые; не бросает. */
  async delivered(): Promise<void> {
    while (this.pending.length > 0) {
      await Promise.all(this.pending.splice(0));
    }
  }
}
