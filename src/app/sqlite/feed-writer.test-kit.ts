// Писатель шины вторым процессом: `bun <файл> <feed.db> <имя> <сколько>` —
// издатель `магазин`, запуск `<имя>`.
import { SQLiteError } from 'bun:sqlite';
import { MemoryLogger } from '#core/testing/memory-logger';
import type { EventEnvelope } from '../events/event-envelope';
import { SqliteFeed } from './sqlite-feed';

const [path = '', name = '', count = '0'] = process.argv.slice(2);
const feed = new SqliteFeed({
  path,
  clock: Date.now,
  logger: new MemoryLogger(),
});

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
  await written(envelope);
  // Дальше без `fsync`: предмет — замки, а не диск; машину здесь не роняют.
  // Соединение открыто первой записью: сама она ждёт занятый файл, `open` — нет.
  // biome-ignore lint/complexity/useLiteralKeys: поле приватное, а соединение — его
  if (i === 0) feed['file']['open']().run('PRAGMA synchronous = OFF');
  // Пауза перемешивает писателей: без неё кончивший запись тут же берёт
  // замок снова, и остальные ждут его до отказа.
  await Bun.sleep(Math.random() * 4);
}

/**
 * На занятой машине партия может не дождаться замка за 2 с — тогда она не
 * записана вовсе, и повтор дубля не даёт.
 */
async function written(envelope: EventEnvelope): Promise<void> {
  const events = [{ from: 'магазин', envelope, to: 'all' as const }];
  for (;;) {
    try {
      await feed.send('магазин', { run: name, events });
      return;
    } catch (error) {
      if (!(error instanceof SQLiteError) || error.code !== 'SQLITE_BUSY') {
        throw error;
      }
    }
  }
}
