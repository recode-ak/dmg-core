import { beforeEach, describe, expect, it } from 'bun:test';
import { ModuleFacades } from '#core/app/facade/module-facades';
import { UserCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import {
  OPEN_TASKS_LIMIT,
  type TaskState,
  TodoModuleDef,
} from '#core/testing/example/platform/domain/todo/index';
import type { ExampleUser } from '#core/testing/example/platform/kernel/app-user';
import {
  expectErr,
  expectOk,
  testAppContext,
  testUuid,
} from '#core/testing/index';
import { TaskRepoFake } from '../task.repo.fake';
import { CreateTaskUc } from './create-task.uc';

const OWNER = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
const T0 = Date.UTC(2026, 9, 1);
const REQ = Trace.fromRequest({ requestId: 'r-1' });

const owner = new UserCaller<ExampleUser>({
  uuid: OWNER,
  hasRole: () => false,
});

let tasks: TaskRepoFake;
let ctx: ReturnType<typeof testAppContext>;
let uc: CreateTaskUc;

beforeEach(() => {
  tasks = new TaskRepoFake();
  ctx = testAppContext({ at: T0 });
  uc = new CreateTaskUc(
    { app: ctx.app, facades: new ModuleFacades(), tasks },
    TodoModuleDef,
  );
});

const create = (title: string) => uc.handle({ title }, owner, REQ);

/** Открытая задача владельца в базе — как от прежних сессий. */
const openTask = (n: number): TaskState => ({
  uuid: testUuid(n),
  ownerId: OWNER,
  title: `Задача ${n}`,
  status: 'open',
  createdAt: T0,
  updatedAt: T0,
  version: 0,
});

describe('CreateTaskUc', () => {
  it('открытая задача вызывающего, событие created, taskId в выходе', async () => {
    const { taskId } = expectOk(await create('Хлеб'));

    expect(tasks.restored(taskId)?.snapshot()).toMatchObject({
      ownerId: OWNER,
      title: 'Хлеб',
      status: 'open',
    });
    expect(ctx.published.map((e) => e.name)).toEqual(['todo.task.created']);
  });

  it('открытых задач владельца уже предел — TASK_TOO_MANY_OPEN, ничего не записано', async () => {
    tasks.seed(
      ...Array.from({ length: OPEN_TASKS_LIMIT }, (_, i) => openTask(i)),
    );

    const res = await create('Лишняя');

    expect(expectErr(res, 'TASK_TOO_MANY_OPEN').payload).toEqual({
      limit: OPEN_TASKS_LIMIT,
    });
    expect(tasks.saved).toEqual([]);
    expect(ctx.published).toEqual([]);
  });
});
