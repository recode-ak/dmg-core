// Писатель ленты вторым процессом: `bun <файл> <feed.db> <имя> <сколько>`.
import { SQLiteError } from 'bun:sqlite';
import type { EventEnvelope } from '../events/event-envelope';
import type { FeedEntry } from '../feed/feed.types';
import { SqliteEventFeed } from './sqlite-event-feed';

const [path = '', name = '', count = '0'] = process.argv.slice(2);
const feed = new SqliteEventFeed(path, Date.now);

for (let i = 0; i < Number(count); i++) {
  const envelope = {
    name: 'todo.task.created',
    payload: {},
    eventId: `${name}-${i}`,
    occurredAt: Date.now(),
    aggregateId: name,
    cause: { kind: 'request', requestId: `${name}-${i}` },
    correlationId: name,
  } as EventEnvelope;
  await written({ envelope, to: 'all' });
  // Пауза перемешивает писателей: без неё кончивший запись тут же берёт
  // замок снова, и остальные ждут его до отказа.
  await Bun.sleep(Math.random() * 4);
}

/**
 * На занятой машине партия может не дождаться замка за 2 с — тогда она не
 * записана вовсе, и повтор дубля не даёт.
 */
async function written(entry: FeedEntry): Promise<void> {
  for (;;) {
    try {
      return await feed.append([entry]);
    } catch (error) {
      if (!(error instanceof SQLiteError) || error.code !== 'SQLITE_BUSY') {
        throw error;
      }
    }
  }
}
