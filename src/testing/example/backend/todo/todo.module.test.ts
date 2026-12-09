import { describe, expect, it } from 'bun:test';
import { ModuleFacades } from '#core/app/facade/module-facades';
import { UserCaller } from '#core/kernel/caller/caller';
import { ok } from '#core/kernel/result/result';
import { Trace } from '#core/kernel/trace/trace';
import {
  ArchiveDoneTasksJobDef,
  CompleteTaskUcDef,
  CreateTaskUcDef,
} from '#core/testing/example/platform/domain/todo/index';
import {
  GetUserUcDef,
  UserEvents,
  UsersModuleDef,
} from '#core/testing/example/platform/domain/users/contract';
import type { ExampleUser } from '#core/testing/example/platform/kernel/app-user';
import {
  AwaitingBus,
  expectOk,
  StubFacade,
  testAppContext,
  testTrace,
  useTempDir,
} from '#core/testing/index';
import { TaskJsonRepo } from './infra/task.json-repo';
import { createTodoModule } from './todo.module';

// Smoke модуля (D-127): модуль собран на настоящем репозитории во временном
// каталоге и пишет на диск — одна команда через `dispatch`, одна доставка
// события через `subscribe`, один `runJob`. Сценарии UC — в их тестах.

const OWNER = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
const owner = new UserCaller<ExampleUser>({
  uuid: OWNER,
  hasRole: () => false,
});

const dir = useTempDir('todo-module-');

function makeModule() {
  const bus = new AwaitingBus();
  const { app } = testAppContext({ at: Date.UTC(2026, 9, 1) });
  const users = new StubFacade(UsersModuleDef).answer(
    GetUserUcDef,
    ({ userId }) => ok({ userId, active: true }),
  );
  const module = createTodoModule({
    app: { ...app, bus },
    facades: new ModuleFacades([users]),
    tasks: new TaskJsonRepo(dir().file('tasks.json')),
  });
  return { module, bus };
}

/** Задача с диска — новым экземпляром репозитория, а не тем, что у модуля. */
const fromDisk = (taskId: string) =>
  new TaskJsonRepo(dir().file('tasks.json')).findById(taskId);

const create = async (module: ReturnType<typeof createTodoModule>) =>
  expectOk(
    await module.dispatch(
      CreateTaskUcDef.command({ title: 'Хлеб' }),
      owner,
      testTrace(),
    ),
  ).taskId;

describe('createTodoModule', () => {
  it('dispatch: команда пишет задачу на диск', async () => {
    const { module } = makeModule();

    const taskId = await create(module);

    expect((await fromDisk(taskId))?.isOpen()).toBe(true);
  });

  it('subscribe: users.user.removed на шине — задачи пользователя в архиве', async () => {
    const { module, bus } = makeModule();
    const taskId = await create(module);
    const off = module.subscribe();

    bus.publish({
      ...UserEvents.removed.make({ userId: OWNER }),
      eventId: 'e-removed',
      occurredAt: Date.UTC(2026, 9, 2),
      aggregateId: OWNER,
      cause: { kind: 'request', requestId: 'r-2' },
      correlationId: 'r-2',
    });
    await bus.delivered();
    off();

    expect((await fromDisk(taskId))?.isArchived()).toBe(true);
  });

  it('runJob: выполненная задача уходит в архив', async () => {
    const { module } = makeModule();
    const taskId = await create(module);
    expectOk(
      await module.dispatch(
        CompleteTaskUcDef.command({ taskId }),
        owner,
        testTrace(),
      ),
    );

    const report = await module.runJob(
      ArchiveDoneTasksJobDef,
      Trace.forJob(ArchiveDoneTasksJobDef),
    );

    expect(expectOk(report)).toEqual({ processed: 1, failed: 0 });
    expect((await fromDisk(taskId))?.isArchived()).toBe(true);
  });
});
