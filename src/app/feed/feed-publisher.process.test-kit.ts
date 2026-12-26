/**
 * Издатель отдельным процессом: `bun feed-publisher.process.test-kit.ts
 * <каталог> <адрес шины> <ускорение> [порт]`. Записи — `records.json`,
 * исходящие — `outgoing.db` (`StoredOutbox`), шине их относит настоящий
 * `FeedSender`, своя шина пишет названия в `own.log`. По HTTP: `GET /records`,
 * `POST /write` `{ title, die? }` — ответ после записи исходящего. Первая
 * строка stdout — порт. Stdin закрыт — прощание с шиной и выход с кодом 0.
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import * as v from 'valibot';
import { ModuleDef } from '#core/domain/contracts/module-def';
import { testAppContext } from '#core/testing/app-context';
import { testEnvelope } from '#core/testing/test-envelope';
import { InProcEventBus } from '../events/in-proc-event-bus';
import { InProcOutbox } from '../events/outbox';
import { SqliteStore } from '../sqlite/sqlite-store';
import { JsonFile } from '../storage/json-file';
import { Lock } from '../uow/lock';
import { BoardModuleDef, CardEvents } from './feed-reader.test-kit';
import { FeedSender, SENDER_TIMES } from './feed-sender';
import { HttpFeed } from './http-feed';
import { route } from './route';
import { StoredOutbox } from './stored-outbox';

const Write = v.object({
  title: v.string(),
  die: v.optional(v.picklist(['before-outbox', 'after-outbox'])),
});
type Die = v.InferOutput<typeof Write>['die'];

const [dir = '', busUrl = '', speed = '1', port = '0'] = process.argv.slice(2);
const kill = () => process.kill(process.pid, 'SIGKILL');

const file = new JsonFile(join(dir, 'records.json'));
const records = async () =>
  v.parse(v.array(v.string()), (await file.read()) ?? []);

const { app } = testAppContext();
const own = new InProcEventBus(app.logger);
own.subscribe(CardEvents.added, async ({ payload }) => {
  appendFileSync(join(dir, 'own.log'), `${payload.title}\n`);
});

/** Свой модуль издателя: те же события, что в его договоре. */
const Board = ModuleDef.define({
  name: 'board',
  label: 'board',
  description: 'Доска издателя.',
  dependsOn: [],
  aggregates: BoardModuleDef.aggregates,
  useCases: [],
  reactions: [],
  jobs: [],
});
const store = new SqliteStore({
  path: join(dir, 'outgoing.db'),
  modules: [Board],
  clock: Date.now,
  outgoing: {
    modules: [BoardModuleDef],
    routes: [route(CardEvents.added, 'all'), route(CardEvents.closed, 'all')],
  },
});

/** Точка падения идущей записи. */
let die: Die;
const inProc = new InProcOutbox(own);
const outbox = new StoredOutbox({
  store,
  logger: app.logger,
  next: {
    put: async (envelopes) => {
      if (die === 'after-outbox') kill();
      await inProc.put(envelopes);
    },
  },
});

/** Сроки отправителя — в `speed` раз короче, как часы шины. */
const sender = new FeedSender(
  {
    app: 'board',
    feed: new HttpFeed({ url: busUrl }, 25_000),
    stores: [store],
    api: { defs: [] },
    logger: app.logger,
    clock: Date.now,
  },
  {
    pollMs: SENDER_TIMES.pollMs / Number(speed),
    markMs: SENDER_TIMES.markMs / Number(speed),
    downMs: SENDER_TIMES.downMs / Number(speed),
  },
);

const writing = new Lock();
const write = (body: v.InferOutput<typeof Write>) =>
  writing.run(async () => {
    die = body.die;
    await file.write([...(await records()), body.title]);
    if (die === 'before-outbox') kill();
    // `eventId` свой у каждого запуска: счётчик заготовки начинается заново.
    const envelope = {
      ...testEnvelope(CardEvents.added, { title: body.title }),
      eventId: randomUUID(),
    };
    await outbox.put([envelope]);
    return envelope.eventId;
  });

async function fetchRequest(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/records') return Response.json(await records());
  if (pathname !== '/write') return new Response('нет', { status: 404 });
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

const served = await serve();
sender.start();
console.log(served.port);
for await (const _ of Bun.stdin.stream());
await sender.stop();
process.exit(0);
