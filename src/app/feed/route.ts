import type { AnyEventDef } from '#core/domain/events/event-def';
import type { EnvelopeOf } from '../events/event-envelope';
import type { Audience, FeedRoute } from './feed.types';

/**
 * Маршрут публичного события в ленту: всем или тому, кого назвал `to`;
 * `null` из `to` — никому.
 */
export function route<D extends AnyEventDef>(
  event: D,
  to: 'all' | ((envelope: EnvelopeOf<D>) => Audience | null),
): FeedRoute {
  if (to === 'all') return { event, to };
  // Маршрут выбирается по имени события: конверт под ним имеет тип `D`.
  return { event, to: (envelope) => to(envelope as EnvelopeOf<D>) };
}
