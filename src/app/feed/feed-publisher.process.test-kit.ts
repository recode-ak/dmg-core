/**
 * Издатель отдельным процессом: `bun feed-publisher.process.test-kit.ts
 * <каталог> [порт]`. Записи — `records.json`, лента — `feed.db`, своя шина
 * пишет названия в `own.log`. По HTTP: `/feed`, `GET /records`,
 * `POST /write` `{ title, die? }`. Первая строка stdout — порт; живёт, пока
 * открыт stdin.
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import * as v from 'valibot';
import { testAppContext } from '#core/testing/app-context';
import { testEnvelope } from '#core/testing/test-envelope';
import { InProcEventBus } from '../events/in-proc-event-bus';
import { CommandEndpoint } from '../remote/command-endpoint';
import { SqliteEventFeed } from '../sqlite/sqlite-event-feed';
import { JsonFile } from '../storage/json-file';
import { Lock } from '../uow/lock';
import { FeedOutbox } from './feed-outbox';
import { BoardModuleDef, CardEvents } from './feed-reader.test-kit';
import { route } from './route';

const Write = v.object({
  title: v.string(),
  die: v.optional(v.picklist(['before-feed', 'after-feed'])),
});
type Die = v.InferOutput<typeof Write>['die'];

const [dir = '', port = '0'] = process.argv.slice(2);
const kill = () => process.kill(process.pid, 'SIGKILL');

const file = new JsonFile(join(dir, 'records.json'));
const records = async () =>
  v.parse(v.array(v.string()), (await file.read()) ?? []);

const { app } = testAppContext();
const bus = new InProcEventBus(app.logger);
bus.subscribe(CardEvents.added, async ({ payload }) => {
  appendFileSync(join(dir, 'own.log'), `${payload.title}\n`);
});

const feed = new SqliteEventFeed(join(dir, 'feed.db'), Date.now);
/** Точка падения идущей записи. */
let die: Die;
const outbox = new FeedOutbox({
  bus,
  logger: app.logger,
  modules: [BoardModuleDef],
  routes: [route(CardEvents.added, 'all'), route(CardEvents.closed, 'all')],
  feed: {
    read: (name, after) => feed.read(name, after),
    append: async (entries) => {
      await feed.append(entries);
      if (die === 'after-feed') kill();
    },
  },
});

const writing = new Lock();
const write = (body: v.InferOutput<typeof Write>) =>
  writing.run(async () => {
    die = body.die;
    await file.write([...(await records()), body.title]);
    if (die === 'before-feed') kill();
    // `eventId` свой у каждого запуска: счётчик заготовки начинается заново.
    const envelope = {
      ...testEnvelope(CardEvents.added, { title: body.title }),
      eventId: randomUUID(),
    };
    await outbox.put([envelope]);
    return envelope.eventId;
  });

const api = {
  dispatchByName: () => Promise.reject(new Error('команд у издателя нет')),
};
const endpoint = new CommandEndpoint(api, [], app.logger, { feed });

async function fetchRequest(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/records') return Response.json(await records());
  if (pathname !== '/write') return endpoint.handle(request);
  const eventId = await write(v.parse(Write, await request.json()));
  return Response.json({ eventId });
}

/** Прежний порт освобождается не сразу — повторяем вслух. */
async function serve() {
  for (let attempt = 1; ; attempt++) {
    try {
      return Bun.serve({
        hostname: '127.0.0.1',
        port: Number(port),
        fetch: fetchRequest,
      });
    } catch (error) {
      if (attempt === 30) throw error;
      console.error(`порт ${port} занят, попытка ${attempt}`);
      await Bun.sleep(100);
    }
  }
}

console.log((await serve()).port);
for await (const _ of Bun.stdin.stream());
process.exit(0);
