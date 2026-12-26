// Порядок из `docs/guides/external-events.md` § 6 дословно, на сборках примера:
// `REPO=<клон> bun guide-tests.ts`. Весть о назначении должна дойти до бота.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repo = process.env.REPO ?? process.cwd();
const at = (path: string) => import(join(repo, 'src', path));
const { MemoryFeed } = await at('app/index.ts');
const { MemoryLogger } = await at('testing/memory-logger.ts');
const { testUuid } = await at('testing/test-uuid.ts');
const { testEnvelope } = await at('testing/test-envelope.ts');
const { UserCaller } = await at('kernel/caller/caller.ts');
const { Trace } = await at('kernel/trace/trace.ts');
const ex = 'testing/example/';
const { UsersServiceApp } = await at(`${ex}feed/feed-example.service.ts`);
const { FeedExampleApp } = await at(`${ex}feed/feed-example.assembly.ts`);
const { FeedBotApp } = await at(`${ex}feed/feed-example.bot.ts`);
const { FeedTodoModuleDef } = await at(`${ex}feed/feed-example.app.ts`);
const todo = await at(`${ex}platform/domain/todo/contract.ts`);
const usersDef = await at(`${ex}platform/domain/users/contract.ts`);
const [ANNA, BORIS] = [testUuid(1), testUuid(2)];

async function run(name: string, before: 'как в гайде' | 'flush до' | 'attach') {
  const dir = mkdtempSync(join(tmpdir(), 'guide-'));
  for (const d of ['users', 'tasks', 'bot']) mkdirSync(join(dir, d));
  const logger = new MemoryLogger();
  const feed = new MemoryFeed({ clock: Date.now, logger });
  const direct = (api: () => any) => ({
    send: async (m: string, c: unknown, w: unknown, t: unknown) =>
      api().dispatchByName(m, c, w, t),
  });
  const users = new UsersServiceApp(
    { mode: 'test', dataDir: join(dir, 'users'), users: [ANNA, BORIS], feed }, { logger });
  const tasks = new FeedExampleApp(
    { mode: 'test', dataDir: join(dir, 'tasks'), users: { transport: direct(() => users.api) }, feed }, { logger });
  await Bun.write(join(dir, 'bot/chats.json'), JSON.stringify({ [BORIS]: 'b' }));
  const sent: string[] = [];
  const bot = new FeedBotApp({
    mode: 'test', dataDir: join(dir, 'bot'), feed,
    users: { transport: direct(() => users.api) }, tasks: { transport: direct(() => tasks.api) },
    send: async (_: string, text: string) => { sent.push(text); },
  }, { logger });
  users.start(); tasks.start(); bot.start();
  if (before === 'flush до') await tasks.sender.flush();
  if (before === 'attach') feed.attach('example-tasks', tasks.sender);

  await bot.feeds.catchUp(); // шаг 3: «подключились, сверка прошла»
  const anna = new UserCaller({ uuid: ANNA, hasRole: () => false });
  const trace = () => Trace.fromRequest({ requestId: crypto.randomUUID() });
  const made = await tasks.api.dispatch(FeedTodoModuleDef, todo.CreateTaskUcDef.command({ title: 'Хлеб' }), anna, trace());
  await tasks.api.dispatch(FeedTodoModuleDef, todo.AssignTaskUcDef.command({ taskId: made.value.taskId, assigneeId: BORIS }), anna, trace());
  await tasks.sender.flush();
  await bot.feeds.catchUp(); // шаг 4: «реакция исполнена»
  console.log(name, '— сообщений боту:', sent.length, '| warn:',
    logger.records.filter((r: any) => r.level === 'warn' && r.message.includes('example-tasks')).map((r: any) => r.message));
  rmSync(dir, { recursive: true });
}

/** «Без самого издателя весть кладут в шину `send` партией от его имени». */
async function withoutPublisher() {
  const feed = new MemoryFeed({ clock: Date.now });
  const dir = mkdtempSync(join(tmpdir(), 'guide-'));
  await Bun.write(join(dir, 'chats.json'), JSON.stringify({ [BORIS]: 'b' }));
  const alive = { send: async () => ({ ok: true, value: { userId: BORIS, active: true } }) };
  const bot = new FeedBotApp({ mode: 'test', dataDir: dir, feed, users: { transport: alive }, tasks: { transport: alive }, send: async () => {} }, { logger: new MemoryLogger() });
  bot.start();
  await bot.feeds.catchUp();
  const envelope = testEnvelope(usersDef.UserEvents.removed, { userId: BORIS });
  await feed.send('users', { run: 'r', events: [{ from: 'users', envelope, to: 'all' }] });
  await bot.feeds.catchUp();
  const chats = await Bun.file(join(dir, 'chats.json')).json();
  console.log('send от имени издателя — чат забыт:', Object.keys(chats).length === 0);
  rmSync(dir, { recursive: true });
}

await run('как в гайде', 'как в гайде');
await run('sender.flush() до первого catchUp', 'flush до');
await run('feed.attach', 'attach');
await withoutPublisher();
process.exit(0);
