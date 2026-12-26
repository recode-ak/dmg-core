// Проба Ф4а: блоки кода гайдов исполнены как есть над сборками примера.
// Запуск из корня: `bun work/works/2026-12-26-scale-bus/probes/docs/guide.ts`;
// типы: `bunx tsc --noEmit -p work/works/2026-12-26-scale-bus/probes/docs`.
// Первым идёт сверка: каждый блок гайда лежит в этом файле дословно.

import { Database } from 'bun:sqlite';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ApiApp,
  type AppContext,
  type AppMode,
  type Clock,
  EventSubscriber,
  FeedEndpoint,
  FeedReader,
  FeedSender,
  HttpFeed,
  InProcEventBus,
  InProcInbox,
  InProcOutbox,
  InProcReplayStore,
  JsonFile,
  JsonlOperationLog,
  type Logger,
  MemoryFeed,
  type Publisher,
  type Published,
  route,
  Trace,
} from 'dmg-core/app';
import { type StateOf, UserCaller } from 'dmg-core';
import {
  type SqliteColumns,
  SqliteFeed,
  SqliteRepository,
  SqliteStore,
} from 'dmg-core/app/sqlite';
import { TaskSqliteRepo } from 'dmg-core/testing/example/backend/todo/infra/task.sqlite-repo';
import {
  ExternalTodoModuleDef,
  FeedTodoModuleDef,
} from 'dmg-core/testing/example/feed/feed-example.app';
import { UsersServiceApp } from 'dmg-core/testing/example/feed/feed-example.service';
import {
  usersEvents,
  usersModule,
} from 'dmg-core/testing/example/feed/feed-example.users';
import {
  AssignTaskUcDef,
  CreateTaskUcDef,
  ReleaseInactiveAssigneesJobDef,
  TaskAr,
  TaskArDef,
  TaskEvents,
  TodoModuleDef,
} from 'dmg-core/testing/example/platform/domain/todo/index';
import {
  ExternalUsersModuleDef,
  UserEvents,
  UsersModuleDef,
} from 'dmg-core/testing/example/platform/domain/users/contract';
import { createTodoModule } from '../../../../../src/testing/example/backend/todo/index';

const ROOT = join(import.meta.dir, '../../../../..');
const GUIDES = [
  'external-events-publish',
  'external-events',
  'module-store',
  'event-bus',
];

// ── Сверка дословности ────────────────────────────────────────────────────
const flat = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('import ') && line !== '//')
    .map((line) => line.replace(/^export /, ''))
    .join('\n');
const self = flat(readFileSync(import.meta.path, 'utf8'));
const blocks = (guide: string, lang: string) =>
  [
    ...readFileSync(join(ROOT, `docs/guides/${guide}.md`), 'utf8').matchAll(
      new RegExp(`^\`\`\`${lang}\\n([\\s\\S]*?)^\`\`\``, 'gm'),
    ),
  ].map((m) => m[1] ?? '');
const failures: string[] = [];
const check = (name: string, ok: boolean) => {
  console.log(ok ? 'ok ' : 'НЕТ', name);
  if (!ok) failures.push(name);
};
for (const guide of GUIDES) {
  blocks(guide, 'ts').forEach((block, i) => {
    check(`${guide}: ts-блок ${i + 1} дословно`, self.includes(flat(block)));
  });
}

// ── Окружение блоков ──────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), 'dmg-guide-'));
const dataDir = dir;
const clock: Clock = Date.now;
const records: string[] = [];
const logger: Logger = {
  debug: () => {},
  info: () => {},
  warn: (_s, message) => void records.push(message),
  error: (_s, message, meta) => void records.push(`${message} ${(meta as { message?: string } | undefined)?.message ?? ''}`),
};
const mode: AppMode = 'test';
const T = 1_800_000_000_000;
const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

function context(): AppContext {
  const bus = new InProcEventBus(logger);
  return {
    bus,
    outbox: new InProcOutbox(bus),
    inbox: new InProcInbox(),
    replay: new InProcReplayStore({ clock }),
    clock,
    logger,
    mode,
    oplog: new JsonlOperationLog(join(dir, 'oplog')),
  };
}

// ── event-bus.md, §3: шина внутри сервиса ─────────────────────────────────
function busInside() {
  const handle = async (_: Request) => new Response('свой маршрут');
  const bus = new SqliteFeed({ path: join(dataDir, 'feed.db'), clock, logger });
  const endpoint = new FeedEndpoint({ feed: bus, logger }); // identify — своя проверка имени
  const fetch = (request: Request) =>
    new URL(request.url).pathname === '/events' ? endpoint.handle(request) : handle(request);
  return fetch;
}

// ── external-events-publish.md, §3–4 ──────────────────────────────────────
async function publish(url: string) {
  const outgoing = {
    modules: [ExternalTodoModuleDef], // договор
    routes: [route(TaskEvents.assigned, 'all')],
  };
  const store = new SqliteStore({ path: join(dataDir, 'todo.db'), modules: [FeedTodoModuleDef], clock, outgoing });
  const tasks = new TaskSqliteRepo(store); // его получает фабрика модуля в `ApiApp`

  // Адресный маршрут из текста §3.
  route(TaskEvents.assigned, ({ payload }) => ({ app: payload.assigneeId }));

  const transport = { send: async () => ({ ok: true as const, value: { userId: uuid(2), active: true } }) };
  const api = new ApiApp(context(), [
    usersModule({ transport: transport as never }, 'example-tasks', logger),
    { def: FeedTodoModuleDef, create: (deps) => createTodoModule({ ...deps, tasks }, FeedTodoModuleDef) },
  ]);

  const sender = new FeedSender({
    app: 'example-tasks', // имя приложения — одна константа на команды, шину и читателя
    feed: new HttpFeed({ url }), // адрес шины
    stores: [store], // все базы и файлы исходящих
    api, logger, clock,
  });
  const tasksEvents: Published = { name: 'example-tasks', modules: [ExternalTodoModuleDef] };

  const port = 0;
  const handle = async (_: Request) => new Response('команды');
  let terminate: () => void = () => {};
  let exited: () => void = () => {};
  const gone = new Promise<void>((done) => {
    exited = done;
  });
  {
    const process = {
      on: (_: string, f: () => void) => {
        terminate = f;
      },
      exit: (_: number) => exited(),
    };
    const server = Bun.serve({ hostname: '127.0.0.1', port, fetch: handle });
    sender.start(); // сервис уже слушает: читатель, получив весть, сразу спрашивает издателя
    for (const signal of ['SIGTERM', 'SIGINT'] as const) { // pm2 шлёт SIGINT
      process.on(signal, () => {
        void sender.stop().then(() => process.exit(0));
      });
    }
    await server.stop(true);
  }

  const anna = new UserCaller<never>({ uuid: uuid(1), hasRole: () => false } as never);
  const trace = () => Trace.fromRequest({ requestId: crypto.randomUUID() });
  const made = await api.dispatch(FeedTodoModuleDef, CreateTaskUcDef.command({ title: 'Хлеб' }), anna, trace());
  if (!made.ok) throw new Error(made.error.code);
  const assigned = await api.dispatch(FeedTodoModuleDef, AssignTaskUcDef.command({ taskId: made.value.taskId, assigneeId: uuid(2) }), anna, trace());
  if (!assigned.ok) throw new Error(assigned.error.code);
  for (let i = 0; i < 500 && (await store.state()).new > 0; i++) await Bun.sleep(50);
  const page = await new HttpFeed({ url }).from(tasksEvents.name).read('school', null);
  check('отдать: событие дошло до шины', page.kind === 'page' && page.events.length === 1);

  records.filter((m) => m.startsWith('Событие')).forEach((m) => console.log(m));
  // §6
  const eventId = 'нет-такого';
  const { new: waiting, refused, oldest } = await store.state();
  const returned = await store.resend(eventId); // без id — все отказанные
  check(`застряло: new ${waiting}, refused ${refused}, oldest ${oldest}, вернулось ${returned}`, waiting === 0 && refused === 0 && returned === 0);

  const started = performance.now();
  terminate();
  await gone;
  check(`SIGTERM: stop() и выход за ${Math.round(performance.now() - started)} мс`, true);
}

// ── §4: издатель и слушатель в одном процессе ─────────────────────────────
function oneProcess() {
  const tasks = new SqliteStore({
    path: join(dir, 'a.db'), modules: [FeedTodoModuleDef], clock,
    outgoing: { modules: [ExternalTodoModuleDef], routes: [route(TaskEvents.assigned, 'all')] },
  });
  const api = { defs: [FeedTodoModuleDef, UsersModuleDef] };
  const build = (stores: SqliteStore[], seen: Pick<ApiApp<never>, 'defs'>) => {
    try {
      new FeedSender({ app: 'a', feed: new MemoryFeed({ clock }), stores, api: seen, logger, clock });
      return 'собран';
    } catch (error) {
      return (error as Error).message;
    }
  };
  check(`без базы: ${build([tasks], api)}`, build([tasks], api).includes('user.removed — exposed'));
  const users = new SqliteStore({
    path: join(dir, 'b.db'), modules: [UsersModuleDef], clock,
    outgoing: { modules: [ExternalUsersModuleDef], routes: [route(UserEvents.removed, () => null)] },
  });
  check('выход 1: база с маршрутом () => null', build([tasks, users], api) === 'собран');
  check(
    'выход 2: api без модуля',
    build([tasks], { defs: api.defs.filter((m) => m.name !== 'users') }) === 'собран',
  );
}

// ── §5: встроенный издатель ───────────────────────────────────────────────
async function embeddedPublisher() {
  const users = [uuid(1), uuid(2)];
  let resyncs = 0;
  const progress = new JsonFile(join(dir, 'embedded-users.json'));
  const resync: Publisher['resync'] = async () => {
    resyncs++;
    return { ok: true, value: undefined };
  };
  const run = async () => {
    const dataDir = join(dir, 'embedded');
    mkdirSync(dataDir, { recursive: true });
    const embedded = new MemoryFeed({ clock, logger });
    const service = new UsersServiceApp({ mode, dataDir, users, feed: embedded }, { logger }); // сборка из пакета сервиса
    embedded.attach('users', service.sender); // `start()` отправителя не зовут
    const unsubscribe = service.start(); // реакции сервиса — на его шине процесса
    const publisher = { ...usersEvents, feed: embedded, progress, resync }; // в `publishers` читателя
    const reader = new FeedReader({
      app: 'host', api: new ApiApp(context(), []), context: context(),
      feed: new MemoryFeed({ clock }), publishers: [publisher],
    });
    await reader.catchUp();
    unsubscribe();
    return { reader, embedded };
  };
  await run();
  check('встроенный: catchUp без start(), сверка прошла', resyncs === 1);
  // Перезапуск после того, как в журнале было место.
  await progress.write({ ...(await progress.read() as object), cursor: { seq: 1, eventId: 'прежний' } });
  records.length = 0;
  await run();
  check(`встроенный, перезапуск: ${records.find((m) => m.startsWith('Место'))}`, records.some((m) => m.startsWith('Место')));
}

// ── external-events.md, §3 и §6 ───────────────────────────────────────────
async function listen(url: string) {
  const api = new ApiApp(context(), []);
  const shared = context();
  const notify = async (_: string, __: unknown) => {};

  {
    const context = shared;
    const feeds = new FeedReader({
      app: 'shop', // то же имя, что у HttpCommandTransport
      api, // ApiApp
      context, // тот же AppContext, что у него
      feed: new HttpFeed({ url }), // шина: одна на приложение
      publishers: [{
        ...usersEvents,
        progress: new JsonFile(join(dataDir, 'feed', 'users.json')), // закладка: своя у издателя
        resync: () => api.runJob(FeedTodoModuleDef, ReleaseInactiveAssigneesJobDef, Trace.forJob(ReleaseInactiveAssigneesJobDef)),
      }],
    });

    // раннер бота: сначала уведомления, потом слушать
    new EventSubscriber(context, 'bot').on(UserEvents.removed, async (event, trace) => notify(event.payload.userId, trace));
    const off = api.subscribe(); // реакции на свои события
    feeds.start();
    // остановка: ждёт начатый этап, сверку не ждёт
    await feeds.stop();
    off();
    check('слушать §3: start и stop', true);
  }
}

async function listenTest() {
  const logger: Logger = { debug() {}, info() {}, warn() {}, error() {} };
  const store = new SqliteStore({
    path: join(dir, 'u.db'), modules: [UsersModuleDef], clock,
    outgoing: { modules: [ExternalUsersModuleDef], routes: [route(UserEvents.removed, 'all')] },
  });
  const sender = new FeedSender({ app: 'users', feed: new MemoryFeed({ clock }), stores: [store], api: { defs: [] }, logger, clock });
  const make = (feed: MemoryFeed) =>
    new FeedReader({
      app: 'shop', api: new ApiApp(context(), []), context: context(), feed,
      publishers: [{ ...usersEvents, progress: new JsonFile(join(dir, 'test-users.json')), resync: async () => ({ ok: true, value: undefined }) }],
    });
  // `feed` блока попадает читателю, который ждёт под именем `feeds`.
  let latest!: MemoryFeed;
  let reader: FeedReader | undefined;
  const feeds = {
    catchUp: () => {
      reader ??= make(latest);
      return reader.catchUp();
    },
  };
  const Real = MemoryFeed;
  {
    const MemoryFeed = class extends Real {
      constructor(spec: ConstructorParameters<typeof Real>[0]) {
        super(spec);
        latest = this;
      }
    };
    const feed = new MemoryFeed({ clock, logger });
    feed.attach('users', sender); // sender — FeedSender издателя на этой же шине
    await feeds.catchUp(); // feeds — FeedReader({ …, feed })
    // действие у издателя
    await feeds.catchUp();
  }
  check('слушать §6: порядок теста', true);
}

// ── module-store.md ───────────────────────────────────────────────────────
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS "task" (
    uuid TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    owner TEXT NOT NULL,
    assignee TEXT,
    state TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS task_owner ON "task" (owner);
`;

class OwnedTaskRepo extends SqliteRepository<typeof TaskArDef, TaskAr> {
  constructor(store: SqliteStore) {
    super(TaskArDef, store, SCHEMA, TaskAr.restore);
  }

  async findActiveByOwner(ownerId: string): Promise<TaskAr[]> {
    const owned = await this.found('WHERE owner = ? ORDER BY rowid', ownerId);
    return owned.filter((task) => task.isActive()); // признак — вопросом Ar
  }

  protected columns(ar: TaskAr): SqliteColumns {
    return { owner: ar.ownerId, assignee: ar.assigneeId ?? null };
  }
}

class PackedTaskRepo extends SqliteRepository<typeof TaskArDef, TaskAr> {
  constructor(store: SqliteStore) {
    super(TaskArDef, store, PACKED, TaskAr.restore);
  }

  protected columns(ar: TaskAr): SqliteColumns {
    return { owner: ar.ownerId };
  }

  protected override encode(state: StateOf<typeof TaskArDef>) {
    return Bun.zstdCompressSync(JSON.stringify(state));
  }

  protected override decode(stored: unknown): unknown {
    return JSON.parse(Bun.zstdDecompressSync(stored as Uint8Array<ArrayBuffer>).toString());
  }
}

const PACKED = `CREATE TABLE IF NOT EXISTS task (
  uuid TEXT PRIMARY KEY, version INTEGER NOT NULL, owner TEXT NOT NULL, state BLOB NOT NULL
) STRICT`;

/** §2 и §3: таблица продукта лежала до базы модуля; первое открытие, конфликт, база в памяти. */
async function ownTable(ar: TaskAr) {
  const path = join(dir, 'lying.db');
  const old = new Database(path, { create: true });
  old.run(PACKED);
  old.query('INSERT INTO task VALUES (?, ?, ?, ?)').run(ar.uuid, 7, ar.ownerId, Bun.zstdCompressSync(JSON.stringify({ ...ar.snapshot(), version: 7 })));
  const at = (path: string) => new PackedTaskRepo(new SqliteStore({ path, modules: [TodoModuleDef], clock }));

  old.run('BEGIN IMMEDIATE');
  const refused = await at(path).findById(ar.uuid).then(() => 'прочла', (error: Error) => error.message);
  check(`первое чтение при чужой записи: ${refused}`, refused === 'database is locked');
  old.run('ROLLBACK');
  const repo = at(path);
  check('своя таблица подхвачена, сжатое прочитано', (await repo.findById(ar.uuid))?.version === 7);
  const names = old.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE name LIKE 'dmg%' AND type = 'table'").all();
  check('чтение завело таблицы пакета', names.length === 2);
  old.run('BEGIN IMMEDIATE');
  check('второе чтение замка не ждёт', (await repo.findById(ar.uuid)) !== undefined);
  old.run('ROLLBACK');
  const lost = await repo.store.commit([repo.writeOf(ar)], []).then(() => 'записано', (error: Error) => error.constructor.name);
  check(`uuid занят: ${lost}`, lost === 'VersionConflict');
  old.query('UPDATE task SET state = ?').run(Bun.zstdCompressSync(JSON.stringify({ ...ar.snapshot(), title: { слово: 'секрет' } })));
  const broken = await repo.checkRecords().then(() => 'прочла', (error: Error) => error.message);
  check(`негодная запись: ${broken}`, broken.includes(ar.uuid) && broken.includes('title') && !broken.includes('секрет'));
  old.close();
  check('базы нет — 0', (await at(join(dir, 'нет.db')).checkRecords()) === 0);
  const memory = at(':memory:');
  await memory.store.commit([memory.writeOf(ar)], []);
  check('база в памяти', (await memory.findById(ar.uuid)) !== undefined);
}

async function moduleStore() {
  const dataDir = join(dir, 'base');
  const store = new SqliteStore({
    path: join(dataDir, 'todo.db'), // файл и каталог появятся при первой записи
    modules: [TodoModuleDef], // чьи агрегаты и события
    clock,
    // outgoing: { modules, routes } — отдавать соседям
    // keep: 'forever' — события не стираются, таблица — история
  });
  const tasks = new TaskSqliteRepo(store); // фабрика модуля получает репозиторий

  const own = new OwnedTaskRepo(new SqliteStore({ path: join(dataDir, 'own.db'), modules: [TodoModuleDef], clock }));
  const ar = TaskAr.create({ uuid: uuid(6), ownerId: uuid(1), title: 'Хлеб' }, T);
  if (!ar.ok) throw new Error('TaskAr.create');
  await store.commit([tasks.writeOf(ar.value)], []);
  await own.store.commit([own.writeOf(ar.value)], []);
  check('репозиторий из гайда находит записанное', (await own.findActiveByOwner(uuid(1))).length === 1);
  await ownTable(ar.value);
  check('save бросает', await tasks.save(ar.value).then(() => false, () => true));

  const records = await tasks.checkRecords(); // сколько прочитано; базы нет — 0; негодная — исключение с uuid и полем, без слов
  const { checked, broken } = await store.checkEvents(); // старое событие не по схеме — в `broken`, выкатку не останавливает
  check(`выкатка: записей ${records}, событий ${checked}, негодных ${broken}`, records === 1 && broken === 0);

  // §6: команда гайда — та же, что в backup.ts, и исполняется.
  const command = blocks('module-store', 'sh')[0]?.trim() ?? '';
  const probe = readFileSync(join(import.meta.dir, 'backup.ts'), 'utf8');
  const code = /const CMD = '(.*)';\n/.exec(probe)?.[1] ?? '';
  check('бэкап: команда гайда — та же, что в backup.ts', command === `bun -e '${code}' <база> <копия>`);
  const copy = join(dir, 'copy.db');
  const run = () =>
    Bun.spawnSync(['sh', '-c', command.replace('<база>', join(dataDir, 'todo.db')).replace('<копия>', copy)], { stdin: 'ignore' }).exitCode;
  check('бэкап: копия снята', run() === 0);
  check('бэкап: поверх готовой — код 1', run() === 1);

  const fts = new Database(':memory:');
  fts.run('CREATE VIRTUAL TABLE f USING fts5(t)');
  let text = '';
  try {
    fts.query('SELECT * FROM f WHERE f MATCH ?').all('секрет:x');
  } catch (error) {
    text = (error as Error).message;
  }
  check(`MATCH: ${text}`, text.includes('секрет'));
}

// ── Имена store и writeOf у репозитория (D-177, «Что сломано») ────────────
async function takenNames() {
  const { TaskRepoFake } = await import('../../../../../src/testing/example/backend/todo/task/task.repo.fake');
  const tasks = Object.assign(new TaskRepoFake(), { store: 'свой член' });
  const { createUsersModule, UserMemoryRepo } = await import('../../../../../src/testing/example/backend/users/index');
  const api = new ApiApp(context(), [
    { def: UsersModuleDef, create: (deps) => createUsersModule({ ...deps, users: new UserMemoryRepo([]) }) },
    { def: TodoModuleDef, create: (deps) => createTodoModule({ ...deps, tasks }, TodoModuleDef) },
  ]);
  records.length = 0;
  const outcome = await api
    .dispatch(TodoModuleDef, CreateTaskUcDef.command({ title: 'Хлеб' }), new UserCaller<never>({ uuid: uuid(1), hasRole: () => false } as never), Trace.fromRequest({ requestId: 'r' }))
    .then((r) => (r.ok ? 'Ok' : r.error.code), (error: Error) => error.message);
  check(`репозиторий с членом store: ${outcome}; ${records.join(' | ')}`, records.some((m) => m.includes('нужны оба')));
}

// ── event-bus.md, §2: команда и конфиг процесса ───────────────────────────
async function busProcess() {
  const block = blocks('event-bus', 'js')[0] ?? '';
  const module = { exports: {} as { apps: { args: string }[] } };
  new Function('module', '__dirname', block)(module, import.meta.dir);
  const probe = createRequire(import.meta.path)('./pm2.config.cjs');
  check('конфиг pm2 гайда равен конфигу пробы', Bun.deepEquals(module.exports, probe));
  const own = join(dir, 'bus');
  mkdirSync(join(own, 'data'), { recursive: true });
  const args = (module.exports.apps[0]?.args ?? '').split(' ').slice(1);
  args[args.length - 1] = '0';
  const child = Bun.spawn(['bun', join(ROOT, 'src/cli/main.ts'), ...args], { cwd: own, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  try {
    let out = '';
    for await (const chunk of child.stdout) {
      out += new TextDecoder().decode(chunk);
      const url = /Шина слушает (http:\/\/127\.0\.0\.1:\d+)/.exec(out)?.[1];
      if (url === undefined) continue;
      const health = await fetch(`${url}/health`);
      check(`шина командой: /health ${health.status}`, health.status === 200);
      break;
    }
  } finally {
    child.kill('SIGTERM');
    check(`шина командой: SIGTERM — код ${await child.exited}`, child.exitCode === 0);
  }
}

const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: busInside() });
const url = `http://127.0.0.1:${server.port}`;
try {
  await publish(url);
  oneProcess();
  await embeddedPublisher();
  await listen(url);
  await listenTest();
  await moduleStore();
  await takenNames();
  await busProcess();
} finally {
  await server.stop(true);
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures.length === 0 ? 'всё прошло' : `не прошло: ${failures.length}`);
process.exit(failures.length === 0 ? 0 : 1);
