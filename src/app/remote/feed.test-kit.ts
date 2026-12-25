/** Запись ленты для тестов провода. */
import { testUuid } from '#core/testing/test-uuid';
import type { FeedEntry } from '../feed/feed.types';

export function feedEntry(n: number): FeedEntry {
  return {
    to: 'all',
    envelope: {
      name: 'todo.task.created',
      payload: { title: `задача ${n}` },
      eventId: testUuid(n),
      occurredAt: Date.now(),
      aggregateId: testUuid(1),
      cause: { kind: 'request', requestId: `r-${n}` },
      correlationId: `c-${n}`,
    },
  };
}
