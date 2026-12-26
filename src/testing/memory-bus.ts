import type { EventBus } from '../app/events/event-bus';
import type { EnvelopeOf, EventEnvelope } from '../app/events/event-envelope';
import type { AnyEventDef } from '../domain/events/event-def';

type Subscription = {
  readonly handler: (envelope: EventEnvelope) => Promise<void>;
  readonly reaction: boolean;
};

/**
 * Шина для тестов: только запоминает опубликованное в `published`; `deliver`
 * ничего не делает — это журнал своих событий.
 */
export class RecordingBus implements EventBus {
  constructor(readonly published: EventEnvelope[] = []) {}

  publish(envelope: EventEnvelope): void {
    this.published.push(envelope);
  }

  deliver(_envelope: EventEnvelope): Promise<void> {
    return Promise.resolve();
  }

  subscribe<D extends AnyEventDef>(
    _def: D,
    _handler: (envelope: EnvelopeOf<D>) => Promise<void>,
    _as?: 'reaction',
  ): () => void {
    return () => {};
  }
}

/**
 * Шина в памяти: запоминает опубликованное и доставляет конверт подписчикам
 * по имени события, не дожидаясь обработчиков (как боевая шина). `deliver`
 * зовёт всех, кроме реакций, ждёт их и бросает первую ошибку: логгера у шины
 * нет. Чужое событие в `published` не попадает.
 */
export class MemoryBus extends RecordingBus {
  private readonly handlers = new Map<string, Set<Subscription>>();

  override publish(envelope: EventEnvelope): void {
    super.publish(envelope);
    for (const { handler } of this.handlers.get(envelope.name) ?? []) {
      void handler(envelope);
    }
  }

  override async deliver(envelope: EventEnvelope): Promise<void> {
    const runs = [...(this.handlers.get(envelope.name) ?? [])]
      .filter(({ reaction }) => !reaction)
      .map(async ({ handler }) => handler(envelope));
    for (const result of await Promise.allSettled(runs)) {
      if (result.status === 'rejected') throw result.reason;
    }
  }

  override subscribe<D extends AnyEventDef>(
    def: D,
    handler: (envelope: EnvelopeOf<D>) => Promise<void>,
    as?: 'reaction',
  ): () => void {
    // Имя события уникально: конверт под этим именем имеет тип def.
    const wrapped = (envelope: EventEnvelope) =>
      handler(envelope as EnvelopeOf<D>);
    const set = this.handlers.get(def.name) ?? new Set();
    const subscription = { handler: wrapped, reaction: as === 'reaction' };
    set.add(subscription);
    this.handlers.set(def.name, set);
    return () => {
      set.delete(subscription);
    };
  }
}
