// Шина, которую убивают посреди партии: `bun <файл> <feed.db>` — пять событий по
// 250 КБ незнакомым адресатам, на третьем `known` убивает свой процесс.
import { MemoryLogger } from '#core/testing/memory-logger';
import { testUuid } from '#core/testing/test-uuid';
import type { EventEnvelope } from '../events/event-envelope';
import { SqliteFeed } from './sqlite-feed';

const [path = ''] = process.argv.slice(2);
let asked = 0;
const feed = new SqliteFeed({
  path,
  clock: Date.now,
  logger: new MemoryLogger(),
  known: () => {
    if (++asked === 3) process.kill(process.pid, 'SIGKILL');
    return false;
  },
});
// Малый кеш: незафиксированные страницы уходят в файл ещё до `COMMIT`.
// biome-ignore lint/complexity/useLiteralKeys: поле приватное, иначе кеш не задать
const file = feed['file'];
await file.patiently(() =>
  file.transaction('BEGIN', (db) => db.run('PRAGMA cache_size = 5')),
);
await feed.send('магазин', {
  run: 'run-1',
  events: [1, 2, 3, 4, 5].map((n) => ({
    from: 'магазин',
    envelope: {
      name: 'todo.task.created',
      payload: { text: 'а'.repeat(125_000) },
      eventId: testUuid(n + 30),
      occurredAt: Date.now(),
      aggregateId: testUuid(1),
      cause: { kind: 'request', requestId: `r-${n}` },
      correlationId: `c-${n}`,
    } as EventEnvelope,
    to: { app: `бот-${n}` },
  })),
});
