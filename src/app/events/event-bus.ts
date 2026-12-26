import type { AnyEventDef } from '#core/domain/events/event-def';
import type { EnvelopeOf, EventEnvelope } from './event-envelope';

/** Шина событий DMG: публикует конверты, подписка — по Def события. */
export type EventBus = {
  publish(envelope: EventEnvelope): void;
  /**
   * Доставка с ожиданием — для чужого события, пришедшего из ленты: зовёт
   * подписчиков, кроме помеченных `'reaction'` (реакции читатель зовёт по
   * одной, `ApiApp.react`), и разрешается после всех.
   */
  deliver(envelope: EventEnvelope): Promise<void>;
  subscribe<D extends AnyEventDef>(
    def: D,
    handler: (envelope: EnvelopeOf<D>) => Promise<void>,
    as?: 'reaction',
  ): () => void;
};
