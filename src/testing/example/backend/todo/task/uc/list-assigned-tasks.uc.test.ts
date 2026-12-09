import { beforeEach, describe, expect, it } from 'bun:test';
import { ModuleFacades } from '#core/app/facade/module-facades';
import { UserCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import {
  type TaskState,
  TodoModuleDef,
} from '#core/testing/example/platform/domain/todo/index';
import type { ExampleUser } from '#core/testing/example/platform/kernel/app-user';
import { expectOk, testAppContext } from '#core/testing/index';
import { TaskRepoFake } from '../task.repo.fake';
import { ListAssignedTasksUc } from './list-assigned-tasks.uc';

// Query субъекта: задачи, назначенные вызывающему (`userId` из вызывающего,
// не из входа); выход — полный state назначенных задач (`view()`). Отбор
// неархивных — выборка репозитория: её держит `task.json-repo.test.ts`.

const OWNER = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
const ASSIGNEE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const OTHER = '1c7a3d2f-9b5e-4a4c-8d3f-2e6b8c0f4a21';
const T0 = Date.UTC(2026, 9, 1);
const REQ = Trace.fromRequest({ requestId: 'r-1' });

const as = (uuid: string) =>
  new UserCaller<ExampleUser>({ uuid, hasRole: () => false });

const row = (title: string, assigneeId: string): TaskState => ({
  uuid: crypto.randomUUID(),
  ownerId: OWNER,
  title,
  status: 'open',
  createdAt: T0,
  updatedAt: T0,
  version: 0,
  assignment: { assigneeId, assignedAt: T0 },
});

let tasks: TaskRepoFake;
let ctx: ReturnType<typeof testAppContext>;
let uc: ListAssignedTasksUc;

beforeEach(() => {
  tasks = new TaskRepoFake();
  ctx = testAppContext({ at: T0 });
  uc = new ListAssignedTasksUc(
    { app: ctx.app, facades: new ModuleFacades(), tasks },
    TodoModuleDef,
  );
});

describe('ListAssignedTasksUc', () => {
  it('задачи, назначенные вызывающему, — полный state каждой, чужие назначения не отдаются', async () => {
    const mine = row('Хлеб', ASSIGNEE);
    tasks.seed(mine, row('Молоко', OTHER));

    const res = await uc.handle({}, as(ASSIGNEE), REQ);

    expect(expectOk(res)).toEqual([tasks.restoredOrThrow(mine.uuid).view()]);
  });
});
