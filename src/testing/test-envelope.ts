import type { EnvelopeOf } from '../app/events/event-envelope';
import { checked, issues } from '../app/use-case/admission';
import type { AnyEventDef, EventOf } from '../domain/events/event-def';
import { TEST_NOW } from './app-context';
import { testUuid } from './test-uuid';

/** Префикс uuid тестовых конвертов — чтобы не совпасть с uuid записей теста. */
const PREFIX = 'e0e0e0e0';

let issued = 0;

/**
 * Конверт события для теста — тот, что пришёл бы из ленты: у каждого вызова
 * свой `eventId`, момент — `TEST_NOW`. Поля не по схеме события — исключение
 * с путями (значений в тексте нет).
 * @see docs/reference/testing.md
 */
export function testEnvelope<D extends AnyEventDef>(
  event: D,
  payload: EventOf<D>['payload'],
): EnvelopeOf<D> {
  const parsed = checked(event.payload, payload);
  if (!parsed.success) {
    const paths = issues(event.payload, parsed).map(({ path }) => path);
    throw new Error(
      `testEnvelope: ${event.name} — поля не по схеме: ${paths.join(', ')}`,
    );
  }
  issued += 1;
  const envelope = {
    name: event.name,
    payload,
    eventId: testUuid(issued, PREFIX),
    occurredAt: TEST_NOW,
    aggregateId: testUuid(0, PREFIX),
    cause: { kind: 'request' as const, requestId: 'r-1' },
    correlationId: 'c-1',
  };
  // Имя и поля взяты из `D`: тип конверта по Def сборкой объекта не выразить.
  return envelope as EnvelopeOf<D>;
}
