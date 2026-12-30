import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ModuleDef } from '#core/domain/contracts/module-def';
import {
  GuestCaller,
  type OperationRef,
  SystemCaller,
  UserCaller,
} from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import { TaskJsonRepo } from '#core/testing/example/backend/todo/infra/task.json-repo';
import { createTodoModule } from '#core/testing/example/backend/todo/todo.module';
import { UserMemoryRepo } from '#core/testing/example/backend/users/infra/user.memory-repo';
import { createUsersModule } from '#core/testing/example/backend/users/users.module';
import {
  ArchiveDoneTasksJobDef,
  AssignTaskUcDef,
  CompleteTaskUcDef,
  CreateTaskUcDef,
  TodoModuleDef,
} from '#core/testing/example/platform/domain/todo/index';
import {
  GetUserUcDef,
  RemoveUserUcDef,
  UsersModuleDef,
} from '#core/testing/example/platform/domain/users/contract';
import type { AppUser } from '#core/testing/example/platform/kernel/app-user';
import {
  AwaitingBus,
  expectErr,
  expectOk,
  testAppContext,
} from '#core/testing/index';
import type { AppContext, ModuleDeps } from '../context';
import type { EventEnvelope } from '../events/event-envelope';
import { InProcOutbox } from '../events/outbox';
import { ModuleFromDef } from '../module/module-from-def';
import { ApiApp } from './api-app';
import type { ModuleFactory } from './api-app.types';

// Сборка учебного приложения `users` + `todo` (todo зависит от users):
// порядок по `dependsOn`, фасады только зависимостей, проверка графа,
// вход команд, Job и реакции через `ApiApp`.

const OWNER = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const T0 = Date.UTC(2026, 9, 1);
/** След нового запроса: каждая команда — своё намерение клиента (D-49, D-56). */
const req = (): Trace => Trace.fromRequest({ requestId: crypto.randomUUID() });

const owner = new UserCaller<AppUser>({
  uuid: OWNER,
  hasRole: () => false,
});
const other = new UserCaller<AppUser>({
  uuid: OTHER,
  hasRole: () => false,
});
const from: OperationRef = { kind: 'useCase', module: 'admin', name: 'purge' };
/** Системный вызов от операции `admin.purge` — UC, доступные только `system`. */
const adminPurge = new SystemCaller<AppUser>(from);

const userRow = (uuid: string) => ({
  uuid,
  status: 'active' as const,
  createdAt: T0,
  updatedAt: T0,
  version: 0,
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'api-app-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Приложение: контекст, репозитории и фабрики, замкнутые на них. */
function makeApp() {
  const bus = new AwaitingBus();
  const app: AppContext = {
    ...testAppContext({ at: T0 }).app,
    bus,
    outbox: new InProcOutbox(bus),
  };
  const users = new UserMemoryRepo([userRow(OWNER), userRow(OTHER)]);
  const tasks = new TaskJsonRepo(join(dir, 'tasks.json'));
  const seen = new Map<string, ModuleDeps>();
  const usersModule: ModuleFactory<AppUser> = {
    def: UsersModuleDef,
    create: (deps) => {
      seen.set('users', deps);
      return createUsersModule({ ...deps, users });
    },
  };
  const todoModule: ModuleFactory<AppUser> = {
    def: TodoModuleDef,
    create: (deps) => {
      seen.set('todo', deps);
      return createTodoModule({ ...deps, tasks });
    },
  };
  return { app, bus, tasks, seen, usersModule, todoModule };
}

const passport = (name: string, dependsOn: readonly ModuleDef[]) =>
  ModuleDef.define({
    name,
    label: name,
    description: `Модуль ${name} для проверки графа.`,
    dependsOn,
    aggregates: [],
    useCases: [],
    reactions: [],
    jobs: [],
  });

/** Модуль без операций — для проверки графа. */
function bare(def: ReturnType<typeof passport>): ModuleFactory<AppUser> {
  return {
    def,
    create: (deps) =>
      new ModuleFromDef(def, { useCases: {}, reactions: {}, jobs: {} }, deps),
  };
}

async function createTask(api: ApiApp<AppUser>, caller = owner) {
  return expectOk(
    await api.dispatch(
      TodoModuleDef,
      CreateTaskUcDef.command({ title: 'Хлеб' }),
      caller,
      req(),
    ),
  ).taskId;
}

describe('ApiApp: сборка', () => {
  it('фабрики в любом порядке — todo собирается после users и зовёт его через фасад', async () => {
    const { app, tasks, usersModule, todoModule } = makeApp();
    const api = new ApiApp(app, [todoModule, usersModule]);
    const taskId = await createTask(api);

    expectOk(
      await api.dispatch(
        TodoModuleDef,
        AssignTaskUcDef.command({ taskId, assigneeId: OTHER }),
        owner,
        req(),
      ),
    );

    expect((await tasks.findById(taskId))?.isAssignedTo(OTHER)).toBe(true);
  });

  it('модуль получает фасады только своих зависимостей', async () => {
    const { app, seen, usersModule, todoModule } = makeApp();
    new ApiApp(app, [todoModule, usersModule]);
    const facadesOf = (name: string) => {
      const deps = seen.get(name);
      if (deps === undefined) throw new Error(`Модуль ${name} не собран`);
      return deps.facades;
    };

    expectOk(
      await facadesOf('todo').call(
        GetUserUcDef,
        { userId: OWNER },
        adminPurge,
        req(),
      ),
    );
    await expect(
      facadesOf('users').call(
        GetUserUcDef,
        { userId: OWNER },
        adminPurge,
        req(),
      ),
    ).rejects.toThrow('Нет фасада модуля для UC getUser');
  });

  it('цикл в dependsOn — исключение сборки с путём цикла', () => {
    const a = passport('a', []);
    const b = passport('b', [a]);
    // Тот же модуль `a`, но уже зависимый от `b`: граф строится по имени, и
    // цикл ловится до сверки Def по ссылке.
    const aOnB = passport('a', [b]);
    const { app } = makeApp();

    expect(() => new ApiApp(app, [bare(aOnB), bare(b)])).toThrow(
      'Цикл в dependsOn: a → b → a',
    );
  });

  it('зависимость без фабрики — исключение сборки', () => {
    const { app, todoModule } = makeApp();

    expect(() => new ApiApp(app, [todoModule])).toThrow(
      'Модуль todo зависит от users, но фабрики users в приложении нет',
    );
  });

  it('повтор модуля — исключение сборки', () => {
    const { app, usersModule } = makeApp();

    expect(() => new ApiApp(app, [usersModule, usersModule])).toThrow(
      'Модуль users подключён дважды',
    );
  });

  it('фабрика вернула модуль другого Def — исключение сборки', () => {
    const { app, usersModule } = makeApp();
    const wrong: ModuleFactory<AppUser> = {
      def: passport('audit', []),
      create: usersModule.create,
    };

    expect(() => new ApiApp(app, [wrong])).toThrow(
      'Фабрика модуля audit вернула модуль users',
    );
  });

  it('фабрика вернула модуль с другим объектом Def того же имени — исключение сборки', () => {
    const { app, usersModule } = makeApp();
    const twin: ModuleFactory<AppUser> = {
      def: passport('users', []),
      create: usersModule.create,
    };

    expect(() => new ApiApp(app, [twin])).toThrow(
      'Фабрика модуля users вернула модуль users: другой объект Def с тем же именем',
    );
  });

  it('Def зависимости — другой объект с тем же именем — исключение сборки', () => {
    const { app, todoModule } = makeApp();
    const twinUsers = bare(passport('users', []));

    expect(() => new ApiApp(app, [twinUsers, todoModule])).toThrow(
      'Модуль todo зависит от users, но фабрика users подключила другой объект Def с тем же именем',
    );
  });
});

describe('ApiApp.dispatch', () => {
  it('модуль не подключён — OPERATION_NOT_FOUND', async () => {
    const { app, usersModule } = makeApp();
    const api = new ApiApp(app, [usersModule]);

    const res = await api.dispatch(
      TodoModuleDef,
      CreateTaskUcDef.command({ title: 'Хлеб' }),
      owner,
      req(),
    );

    expect(expectErr(res, 'OPERATION_NOT_FOUND').payload).toEqual({
      module: 'todo',
      uc: 'createTask',
    });
  });

  it('команда UC чужого модуля — ошибка компиляции', async () => {
    const { app, usersModule, todoModule } = makeApp();
    const api = new ApiApp(app, [usersModule, todoModule]);

    const res = await api.dispatch(
      UsersModuleDef,
      // @ts-expect-error createTask не из модуля users
      CreateTaskUcDef.command({ title: 'Хлеб' }),
      owner,
      req(),
    );

    expectErr(res, 'OPERATION_NOT_FOUND');
  });
});

describe('ApiApp.dispatchByName', () => {
  it('модуль и UC по имени — тот же Result, что у dispatch', async () => {
    const { app, tasks, usersModule, todoModule } = makeApp();
    const api = new ApiApp(app, [usersModule, todoModule]);

    const res = await api.dispatchByName(
      'todo',
      { uc: 'createTask', input: { title: 'Хлеб' } },
      owner,
      req(),
    );

    const { taskId } = expectOk(res) as { taskId: string };
    expect(await tasks.findById(taskId)).toBeDefined();
  });

  it('вход не проходит схему UC — INPUT_VALIDATION', async () => {
    const { app, usersModule, todoModule } = makeApp();
    const api = new ApiApp(app, [usersModule, todoModule]);

    const res = await api.dispatchByName(
      'todo',
      { uc: 'createTask', input: { title: 42 } },
      owner,
      req(),
    );

    expectErr(res, 'INPUT_VALIDATION');
  });

  it('вид вызывающего не в callers — UNAUTHORIZED', async () => {
    const { app, usersModule, todoModule } = makeApp();
    const api = new ApiApp(app, [usersModule, todoModule]);

    const res = await api.dispatchByName(
      'todo',
      { uc: 'createTask', input: { title: 'Хлеб' } },
      new GuestCaller(),
      req(),
    );

    expect(res).toMatchObject({ ok: false, error: { code: 'UNAUTHORIZED' } });
  });

  it('Policy отказывает (чужая задача) — ACCESS_DENIED', async () => {
    const { app, usersModule, todoModule } = makeApp();
    const api = new ApiApp(app, [usersModule, todoModule]);
    const taskId = await createTask(api);

    const res = await api.dispatchByName(
      'todo',
      { uc: 'completeTask', input: { taskId } },
      other,
      req(),
    );

    expect(res).toMatchObject({ ok: false, error: { code: 'ACCESS_DENIED' } });
  });

  it('неизвестный модуль или UC — OPERATION_NOT_FOUND с адресом', async () => {
    const { app, usersModule, todoModule } = makeApp();
    const api = new ApiApp(app, [usersModule, todoModule]);
    const call = (module: string, uc: string) =>
      api.dispatchByName(module, { uc, input: {} }, owner, req());

    const notFound = (module: string, uc: string) => ({
      ok: false,
      error: { code: 'OPERATION_NOT_FOUND', payload: { module, uc } },
    });
    expect(await call('nope', 'createTask')).toMatchObject(
      notFound('nope', 'createTask'),
    );
    expect(await call('todo', 'nope')).toMatchObject(notFound('todo', 'nope'));
  });
});

describe('ApiApp.runJob', () => {
  it('прогоняет Job модуля', async () => {
    const { app, tasks, usersModule, todoModule } = makeApp();
    const api = new ApiApp(app, [usersModule, todoModule]);
    const taskId = await createTask(api);
    expectOk(
      await api.dispatch(
        TodoModuleDef,
        CompleteTaskUcDef.command({ taskId }),
        owner,
        req(),
      ),
    );

    const report = await api.runJob(
      TodoModuleDef,
      ArchiveDoneTasksJobDef,
      Trace.forJob(ArchiveDoneTasksJobDef),
    );

    expect(expectOk(report)).toEqual({ processed: 1, failed: 0 });
    expect((await tasks.findById(taskId))?.isArchived()).toBe(true);
  });

  it('модуль не подключён — исключение', async () => {
    const { app, usersModule } = makeApp();
    const api = new ApiApp(app, [usersModule]);

    await expect(
      api.runJob(
        TodoModuleDef,
        ArchiveDoneTasksJobDef,
        Trace.forJob(ArchiveDoneTasksJobDef),
      ),
    ).rejects.toThrow('Модуль todo не подключён к приложению');
  });
});

describe('ApiApp.subscribe', () => {
  const removed = (api: ApiApp<AppUser>, userId: string) =>
    api.dispatch(
      UsersModuleDef,
      RemoveUserUcDef.command({ userId }),
      adminPurge,
      req(),
    );

  it('событие users доходит до реакции todo; отписка снимает все', async () => {
    const { app, bus, tasks, usersModule, todoModule } = makeApp();
    const api = new ApiApp(app, [usersModule, todoModule]);
    const mine = await createTask(api, owner);
    const theirs = await createTask(api, other);

    const off = api.subscribe();
    expectOk(await removed(api, OWNER));
    await bus.delivered();
    off();
    expectOk(await removed(api, OTHER));
    await bus.delivered();

    expect((await tasks.findById(mine))?.isArchived()).toBe(true);
    expect((await tasks.findById(theirs))?.isArchived()).toBe(false);
  });

  it('повторный subscribe() без отписки — исключение (двойная обработка событий)', () => {
    const { app, usersModule, todoModule } = makeApp();
    const api = new ApiApp(app, [usersModule, todoModule]);
    api.subscribe();
    expect(() => api.subscribe()).toThrow(
      'Реакции приложения уже подписаны на шину',
    );
  });

  it('после отписки можно подписаться снова (повторная отписка безвредна)', async () => {
    const { app, bus, tasks, usersModule, todoModule } = makeApp();
    const api = new ApiApp(app, [usersModule, todoModule]);
    const taskId = await createTask(api, owner);

    const off = api.subscribe();
    off();
    off();
    api.subscribe();
    expectOk(await removed(api, OWNER));
    await bus.delivered();

    expect((await tasks.findById(taskId))?.isArchived()).toBe(true);
  });

  it('старая отписка, позванная снова, новую подписку не снимает', async () => {
    const { app, usersModule, todoModule } = makeApp();
    const api = new ApiApp(app, [usersModule, todoModule]);
    const off = api.subscribe();
    await off();
    api.subscribe();
    await off();
    expect(() => api.subscribe()).toThrow();
  });

  it('без подписки событие никого не будит', async () => {
    const { app, bus, tasks, usersModule, todoModule } = makeApp();
    const api = new ApiApp(app, [usersModule, todoModule]);
    const taskId = await createTask(api);

    expectOk(await removed(api, OWNER));
    await bus.delivered();

    expect(bus.published.map((e: EventEnvelope) => e.name)).toContain(
      'users.user.removed',
    );
    expect((await tasks.findById(taskId))?.isArchived()).toBe(false);
  });
});
