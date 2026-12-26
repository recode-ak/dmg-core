// Ревью Ф3б: издатель по примеру листа transport-bus.md — users и todo примера,
// шина по HTTP; удаление, чтение соседом, затем kill и новый запуск.
// Запуск: REPO=<клон> bun sheet.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const root = process.env.REPO ?? process.cwd();
const at = (p: string) => import(`${root}/src/${p}.ts`);
const { ApiApp, FeedEndpoint, FeedSender, HttpFeed, InProcOutbox, StoredOutbox, route } = await at('app/index');
const { SqliteFeed, SqliteStore } = await at('app/sqlite/index');
const { InProcEventBus } = await at('app/events/in-proc-event-bus');
const { testAppContext } = await at('testing/app-context');
const { MemoryLogger } = await at('testing/memory-logger');
const { testUuid } = await at('testing/test-uuid');
const { createUsersModule, UserMemoryRepo } = await at('testing/example/backend/users/index');
const { ExternalUsersModuleDef, RemoveUserUcDef, UserEvents, UsersModuleDef } = await at('testing/example/platform/domain/users/contract');
const { SystemCaller } = await at('core/kernel/caller/caller').catch(() => at('kernel/caller/caller'));
const { Trace } = await at('kernel/trace/trace');
const dataDir = mkdtempSync(join(tmpdir(), 'stored-sheet-'));
const clock = Date.now;
const logger = new MemoryLogger();
const bus = new InProcEventBus(logger);
const shina = new SqliteFeed({ path: join(dataDir, 'feed.db'), clock, logger });
const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: new FeedEndpoint({ feed: shina, logger }).handle });
const feed = new HttpFeed({ url: `http://127.0.0.1:${server.port}` }, 25_000);
const app = 'users';
try {
  // --- из листа, дословно
  const outgoing = new SqliteStore({
    path: join(dataDir, 'outgoing.db'), modules: [UsersModuleDef], clock,
    outgoing: { modules: [ExternalUsersModuleDef], routes: [route(UserEvents.removed, 'all')] },
  });
  const outbox = new StoredOutbox({ store: outgoing, next: new InProcOutbox(bus), logger });
  // ---
  const seen: string[] = [];
  bus.subscribe(UserEvents.removed, async (e: any) => void seen.push(e.payload.userId));
  const ctx = { ...testAppContext().app, clock, logger, bus, outbox };
  const users = new UserMemoryRepo([1, 2, 3].map((n) => ({ uuid: testUuid(n), status: 'active', createdAt: 1, updatedAt: 1, version: 0 })));
  const api = new ApiApp(ctx, [{ def: UsersModuleDef, create: (deps: any) => createUsersModule({ ...deps, users }) }]);
  const sender = new FeedSender({ app, feed, stores: [outgoing], api, logger, clock });
  sender.start();
  const remove = (n: number) => api.dispatch(UsersModuleDef, RemoveUserUcDef.command({ userId: testUuid(n) }), new SystemCaller({ kind: 'app', module: 'app', name: 'admin' }), Trace.fromRequest({ requestId: `r${n}` }));
  for (const n of [1, 2]) console.log('removeUser', (await remove(n)).ok);
  for (let i = 0; i < 100 && (await outgoing.state()).new > 0; i++) await Bun.sleep(50);
  const page = await feed.from(app).read('school', null);
  console.log('сосед видит', page.events.map((e: any) => e.envelope.payload.userId.slice(-1)), 'своя шина', seen.map((s) => s.slice(-1)), 'очередь', await outgoing.state());
  await sender.stop();
  console.log('лог', logger.records.filter((r: any) => r.level !== 'info').map((r: any) => r.message));
} finally { server.stop(true); rmSync(dataDir, { recursive: true, force: true }); }
