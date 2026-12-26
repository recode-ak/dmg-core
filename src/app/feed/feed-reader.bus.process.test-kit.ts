/**
 * Издатель отдельным процессом: `bun feed-reader.bus.process.test-kit.ts
 * <каталог> <адрес шины> <порт>`. Настоящий `FeedSender` над `HttpFeed`
 * отдаёт события из `events.json` каталога, а порт отвечает 200, пока процесс
 * жив, — его переспрашивает реакция читателя. Первая строка вывода — готов.
 * `SIGTERM` — прощание с шиной и код 0. Stdin закрыт — запустивший умер:
 * выход сразу, иначе процесс отмечался бы на чужом порту и дальше.
 */
import { join } from 'node:path';
import { MemoryLogger } from '#core/testing/memory-logger';
import type { EventEnvelope } from '../events/event-envelope';
import type { Outgoing } from './feed.types';
import { BoardModuleDef, CardEvents } from './feed-reader.test-kit';
import { FeedSender } from './feed-sender';
import { HttpFeed } from './http-feed';
import { route } from './route';

/** Все сроки шины в десять раз короче настоящих. */
const TIMES = { pollMs: 20, markMs: 1000, downMs: 500 };

/** Исходящие из файла; отметки живут, пока жив процесс: шина отсеет повтор. */
function outgoing(path: string): Outgoing {
  const sent = new Set<string>();
  const pending = async (): Promise<EventEnvelope[]> => {
    const file = Bun.file(path);
    if (!(await file.exists())) return [];
    const all: EventEnvelope[] = await file.json();
    return all.filter((e) => !sent.has(e.eventId));
  };
  return {
    modules: [BoardModuleDef],
    outgoing: {
      modules: [BoardModuleDef],
      routes: [route(CardEvents.added, 'all'), route(CardEvents.closed, 'all')],
    },
    pending: async (limit) => (await pending()).slice(0, limit),
    mark: async (marks) => {
      for (const { eventId } of marks) sent.add(eventId);
    },
    resend: async () => 0,
    state: async () => ({ new: (await pending()).length, refused: 0 }),
  };
}

async function main(dir: string, bus: string, port: number) {
  const sender = new FeedSender(
    {
      app: 'board',
      feed: new HttpFeed({ url: bus }, 25_000),
      stores: [outgoing(join(dir, 'events.json'))],
      api: { defs: [] },
      logger: new MemoryLogger(),
      clock: Date.now,
    },
    TIMES,
  );
  Bun.serve({ hostname: '127.0.0.1', port, fetch: () => new Response() });
  process.on('SIGTERM', () => {
    void sender.stop().then(() => process.exit(0));
  });
  sender.start();
  process.stdout.write('ready\n');
  for await (const _ of Bun.stdin.stream());
  process.exit(1);
}

if (import.meta.main) {
  const [dir = '', bus = '', port = ''] = process.argv.slice(2);
  await main(dir, bus, Number(port));
}
