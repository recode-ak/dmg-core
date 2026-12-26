import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { SystemCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import { testAppContext } from '#core/testing/app-context';
import {
  createUsersModule,
  UserMemoryRepo,
} from '#core/testing/example/backend/users/index';
import {
  ExternalUsersModuleDef,
  RemoveUserUcDef,
  UserEvents,
  UsersModuleDef,
} from '#core/testing/example/platform/domain/users/contract';
import type { AppUser } from '#core/testing/example/platform/kernel/app-user';
import { MemoryLogger } from '#core/testing/memory-logger';
import { useTempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import { ApiApp } from '../api-app/api-app';
import type { EventEnvelope } from '../events/event-envelope';
import type { Outbox } from '../events/outbox';
import {
  DocAr,
  DocArDef,
  DocEvents,
  DocRepo,
  docStore,
  moduleWith,
  unitOfWork,
} from '../sqlite/sqlite-repository.test-kit';
import { SqliteStore } from '../sqlite/sqlite-store';
import {
  AT,
  ContractEvents,
  ContractModuleDef,
  envelope,
  RecEvents,
  rows,
  ShopModuleDef,
} from '../sqlite/sqlite-store.test-kit';
import type { FeedRoutes } from './feed.types';
import { added, gate } from './feed-reader.test-kit';
import { FeedSender } from './feed-sender';
import { MemoryFeed } from './memory-feed';
import { route } from './route';
import { StoredOutbox } from './stored-outbox';

/** Значение поля: в логе его быть не должно. */
const SECRET = 'Иванова';

const outgoing: FeedRoutes = {
  modules: [ContractModuleDef],
  routes: [
    route(ContractEvents.changed, 'all'),
    route(ContractEvents.closed, 'all'),
  ],
};

const dir = useTempDir('stored-outbox-');

const path = () => dir().file('outgoing.db');

const open = (spec: { outgoing?: FeedRoutes } = { outgoing }) =>
  new SqliteStore({
    path: path(),
    modules: [ShopModuleDef, moduleWith('docs', [DocArDef])],
    clock: () => AT,
    ...spec,
  });

const routed = (n: number) => envelope(n, SECRET, RecEvents.changed.name);
const internal = (n: number) => envelope(n, SECRET, RecEvents.noted.name);
/** Событие второго модуля файла. */
const beside = (n: number) => envelope(n, SECRET, DocEvents.changed.name);
const foreign = () => added(SECRET);

const stored = () =>
  rows<{ id: string; status: string }>(
    path(),
    'SELECT event_id AS id, status FROM dmg_event ORDER BY seq',
  );

/** Файл исходящих, чьи фиксации видны тесту и ответ можно подменить. */
function watched(store = open()) {
  const commits: string[][] = [];
  const control: { commit?: () => Promise<void> } = {};
  return {
    commits,
    control,
    modules: store.modules,
    outgoing: store.outgoing,
    async commit(_: readonly unknown[], events: readonly EventEnvelope[]) {
      commits.push(events.map((e) => e.eventId));
      await control.commit?.();
      await store.commit([], events);
    },
  };
}

function setup(store = watched(), put?: Outbox['put']) {
  const logger = new MemoryLogger();
  const batches: (readonly EventEnvelope[])[] = [];
  const next: Outbox = {
    async put(envelopes) {
      batches.push(envelopes);
      await put?.(envelopes);
    },
  };
  const box = new StoredOutbox({ store, next, logger });
  return { box, store, logger, batches };
}

describe('StoredOutbox: объявление', () => {
  test('файл без outgoing — отказ сборки с именами модулей', () => {
    const bare = new SqliteStore({
      path: path(),
      modules: [ShopModuleDef, moduleWith('bank', [])],
      clock: () => AT,
    });
    expect(() => setup(watched(bare))).toThrow(
      new Error('StoredOutbox: файл исходящих shop, bank открыт без outgoing'),
    );
  });

  test('outgoing без модулей и маршрутов — законно, своё ложится own', async () => {
    const empty = open({ outgoing: { modules: [], routes: [] } });
    const { box } = setup(watched(empty));
    await box.put([routed(1)]);
    expect(stored()).toEqual([{ id: testUuid(1), status: 'own' }]);
  });
});

describe('StoredOutbox: партия', () => {
  test('события обоих модулей — в файл, и внутренние; next получил всю партию тем же массивом', async () => {
    const { box, store, batches, logger } = setup();
    const batch = [routed(1), internal(2), foreign(), beside(3)];
    await box.put(batch);
    expect(store.commits).toEqual([[testUuid(1), testUuid(2), testUuid(3)]]);
    expect(stored()).toEqual([
      { id: testUuid(1), status: 'new' },
      { id: testUuid(2), status: 'own' },
      { id: testUuid(3), status: 'own' },
    ]);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toBe(batch);
    expect(logger.records).toEqual([]);
  });

  test('только чужие — фиксации нет и файл не появился', async () => {
    const { box, store, batches } = setup();
    const batch = [foreign()];
    await box.put(batch);
    expect(store.commits).toEqual([]);
    expect(existsSync(path())).toBe(false);
    expect(batches[0]).toBe(batch);
  });

  test('файл записан до next', async () => {
    const seen: number[] = [];
    const { box } = setup(watched(), async () => {
      seen.push(stored().length);
    });
    await box.put([routed(1)]);
    expect(seen).toEqual([1]);
  });

  test('пока запись занята: чужая партия не обгоняет, своя уходит в фиксацию сразу', async () => {
    const held = gate();
    const store = watched();
    store.control.commit = () => held.opened;
    const { box, batches } = setup(store);
    const [first, second, third] = [[routed(1)], [foreign()], [routed(2)]];
    const puts = [first, second, third].map((b) => box.put(b));
    await Bun.sleep(0);
    expect(store.commits).toEqual([[testUuid(1)], [testUuid(2)]]);
    expect(batches).toEqual([]);
    held.open();
    await Promise.all(puts);
    expect(batches).toEqual([first, second, third]);
  });
});

describe('StoredOutbox: сбои', () => {
  const locked = async () => {
    throw new Error('database is locked');
  };

  test('фиксация бросила — put принят, next получил всё, одна `error`; следующий пишет', async () => {
    const { box, store, batches, logger } = setup();
    store.control.commit = locked;
    const batch = [routed(1), foreign(), internal(2)];
    await box.put(batch);
    expect(batches[0]).toBe(batch);
    expect(logger.records).toEqual([
      expect.objectContaining({
        level: 'error',
        source: 'stored-outbox',
        message: 'Исходящие не записаны: события не уйдут шине',
        meta: {
          events: [RecEvents.changed.name, RecEvents.noted.name],
          eventIds: [testUuid(1), testUuid(2)],
          reason: 'database is locked',
        },
      }),
    ]);
    expect(JSON.stringify(logger.records)).not.toContain(SECRET);

    delete store.control.commit;
    await box.put([routed(3)]);
    expect(stored()).toEqual([{ id: testUuid(3), status: 'new' }]);
  });

  test('отказ фиксации, пока put ждёт очереди, процесс не роняет', async () => {
    const unhandled: unknown[] = [];
    const listen = (error: unknown) => unhandled.push(error);
    process.on('unhandledRejection', listen);
    try {
      const held = gate();
      const store = watched();
      store.control.commit = locked;
      const { box, batches } = setup(store, () => held.opened);
      const puts = [box.put([foreign()]), box.put([routed(1)])];
      // Отказ виден процессу на следующем обороте цикла.
      await Bun.sleep(5);
      expect(unhandled).toEqual([]);
      held.open();
      await Promise.all(puts);
      expect(batches).toHaveLength(2);
    } finally {
      process.off('unhandledRejection', listen);
    }
  });

  const unwritable = (n: number) =>
    envelope(n, 1n as never, RecEvents.changed.name);

  test('негодный конверт в файл не идёт, соседи идут, next получил всю партию', async () => {
    const { box, batches, logger } = setup();
    const batch = [routed(1), unwritable(2), routed(3)];
    await box.put(batch);
    expect(stored().map((r) => r.id)).toEqual([testUuid(1), testUuid(3)]);
    expect(batches[0]).toBe(batch);
    expect(logger.records).toEqual([
      expect.objectContaining({
        level: 'error',
        source: 'stored-outbox',
        message: `Событие ${RecEvents.changed.name} не в исходящих: конверт не сериализуется (TypeError)`,
        meta: { event: RecEvents.changed.name, eventId: testUuid(2) },
      }),
    ]);
  });

  test('чужой негодный конверт — не его дело: в логе пусто', async () => {
    const { box, batches, logger } = setup();
    const batch = [envelope(1, 1n as never, 'board.card.added')];
    await box.put(batch);
    expect(batches[0]).toBe(batch);
    expect(logger.records).toEqual([]);
  });

  test('логгер бросает — next позван и при негодном конверте, и при сбое файла', async () => {
    const { box, store, batches, logger } = setup();
    logger.error = () => {
      throw new Error('писать некуда');
    };
    await box.put([unwritable(1)]);
    store.control.commit = locked;
    await box.put([routed(2)]);
    expect(batches).toHaveLength(2);
  });

  test('негодны все — фиксации нет, next позван', async () => {
    const { box, store, batches, logger } = setup();
    await box.put([unwritable(1), unwritable(2)]);
    expect(store.commits).toEqual([]);
    expect(batches).toHaveLength(1);
    expect(logger.records).toHaveLength(2);
  });

  test('next бросил — то же исключение наружу, события в файле, следующий put идёт', async () => {
    const failure = new Error('история не записана');
    const calls = { count: 0 };
    const { box, batches } = setup(watched(), async () => {
      if (calls.count++ === 0) throw failure;
    });
    const thrown = await box.put([routed(1)]).catch((e: unknown) => e);
    expect(thrown).toBe(failure);
    expect(stored().map((r) => r.id)).toEqual([testUuid(1)]);
    await box.put([routed(2)]);
    expect(batches).toHaveLength(2);
    expect(stored().map((r) => r.id)).toEqual([testUuid(1), testUuid(2)]);
  });
});

describe('StoredOutbox: настоящий файл и приложение', () => {
  test('файл заперт дольше срока — put отвечает, next позван; освободили — пишет', async () => {
    const { box, batches, logger } = setup();
    await box.put([routed(1)]);
    const other = new Database(path());
    try {
      other.run('BEGIN IMMEDIATE');
      const from = performance.now();
      await box.put([routed(2)]);
      const waited = performance.now() - from;
      // Срок занятого файла — 2 с; сверху — запас на медленный диск.
      expect(waited).toBeGreaterThan(1500);
      expect(waited).toBeLessThan(15_000);
      other.run('COMMIT');
    } finally {
      other.close();
    }
    expect(batches).toHaveLength(2);
    expect(logger.records.map((r) => r.level)).toEqual(['error']);
    await box.put([routed(3)]);
    expect(stored().map((r) => r.id)).toEqual([testUuid(1), testUuid(3)]);
  }, 30_000);

  test('модуль не меняется: removeUser виден соседу и своей шине; модуль с базой в файл не пишет', async () => {
    const ctx = testAppContext();
    const feed = new MemoryFeed({ clock: ctx.app.clock });
    const store = new SqliteStore({
      path: path(),
      modules: [UsersModuleDef],
      clock: ctx.app.clock,
      outgoing: {
        modules: [ExternalUsersModuleDef],
        routes: [route(UserEvents.removed, 'all')],
      },
    });
    const box = new StoredOutbox({
      store,
      next: ctx.app.outbox,
      logger: ctx.app.logger,
    });
    const at = ctx.app.clock();
    const userId = testUuid(2);
    const users = new UserMemoryRepo([
      {
        uuid: userId,
        status: 'active',
        createdAt: at,
        updatedAt: at,
        version: 0,
      },
    ]);
    const api = new ApiApp<AppUser>({ ...ctx.app, outbox: box }, [
      {
        def: UsersModuleDef,
        create: (deps) => createUsersModule({ ...deps, users }),
      },
    ]);
    feed.attach(
      'users',
      new FeedSender({
        app: 'users',
        feed,
        stores: [store],
        api,
        logger: ctx.app.logger,
        clock: ctx.app.clock,
      }),
    );

    const done = await api.dispatch(
      UsersModuleDef,
      RemoveUserUcDef.command({ userId }),
      new SystemCaller<AppUser>({ kind: 'app', module: 'app', name: 'admin' }),
      Trace.fromRequest({ requestId: 'r-remove' }),
    );

    expect(done.ok).toBe(true);
    const page = await feed.from('users').read('school', null);
    if (page.kind !== 'page') throw new Error('шина потеряла место');
    expect(page.events.map((e) => e.envelope)).toMatchObject([
      { name: UserEvents.removed.name, payload: { userId } },
    ]);
    expect(ctx.published.map((e) => e.name)).toEqual([UserEvents.removed.name]);
    const written = stored();

    const docs = new DocRepo(docStore(dir().file('docs.db')));
    const doc = DocAr.create(testUuid(3), 'черновик');
    doc.write('чистовик');
    const uow = unitOfWork(box);
    uow.register(doc, docs);
    expect((await uow.commit()).ok).toBe(true);

    expect(ctx.published.map((e) => e.name)).toEqual([
      UserEvents.removed.name,
      'shop.doc.changed',
    ]);
    expect(stored()).toEqual(written);
    // Чужое событие, дошедшее до файла, он отверг бы с `error`.
    expect(ctx.logs.filter((l) => l.level === 'error')).toEqual([]);
  });
});
