import { beforeEach, describe, expect, it } from 'bun:test';
import { ModuleFacades } from '#core/app/facade/module-facades';
import { ok } from '#core/kernel/result/result';
import { Trace } from '#core/kernel/trace/trace';
import {
  ReleaseInactiveAssigneesJobDef,
  TaskAr,
  type TaskState,
  TodoModuleDef,
} from '#core/testing/example/platform/domain/todo/index';
import {
  GetUserUcDef,
  UserErrors,
  UsersModuleDef,
} from '#core/testing/example/platform/domain/users/contract';
import { expectOk, StubFacade, testAppContext } from '#core/testing/index';
import { TaskRepoFake } from '../task.repo.fake';
import { ReleaseInactiveAssigneesJob } from './release-inactive-assignees.job';

// Job с вызовом чужого модуля: `users` — `StubFacade` по Def из его
// контракта (ARC-06), отвечает активностью по `userId`; решение над
// ответом — `AssigneeReleaseDcs`. Репозиторий — фейк порта.

const OWNER = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
const ACTIVE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const GONE = '1c7a3d2f-9b5e-4a4c-8d3f-2e6b8c0f4a21';
const UNKNOWN = '7f1e2d3c-4b5a-4c6d-9e8f-0a1b2c3d4e5f';
const T0 = Date.UTC(2026, 9, 1);
const T1 = Date.UTC(2026, 9, 2, 4);

const row = (assigneeId: string): TaskState => ({
  uuid: crypto.randomUUID(),
  ownerId: OWNER,
  title: 'Задача',
  status: 'open',
  createdAt: T0,
  updatedAt: T0,
  version: 0,
  assignment: { assigneeId, assignedAt: T0 },
});

let tasks: TaskRepoFake;
let users: StubFacade<typeof UsersModuleDef>;
let ctx: ReturnType<typeof testAppContext>;

beforeEach(() => {
  tasks = new TaskRepoFake();
  users = new StubFacade(UsersModuleDef).answer(GetUserUcDef, ({ userId }) =>
    userId === UNKNOWN
      ? UserErrors.NOT_FOUND.err({ userId })
      : ok({ userId, active: userId === ACTIVE }),
  );
  ctx = testAppContext({ at: T1 });
});

const makeJob = () =>
  new ReleaseInactiveAssigneesJob(
    { app: ctx.app, facades: new ModuleFacades([users]), tasks },
    TodoModuleDef,
  );

const trace = Trace.forJob(ReleaseInactiveAssigneesJobDef);
const run = (job = makeJob()) => job.handle(trace);

describe('ReleaseInactiveAssigneesJob', () => {
  it('неактивный исполнитель снят, активный остался; users спрошен от задания', async () => {
    const kept = row(ACTIVE);
    const released = row(GONE);
    tasks.seed(kept, released);
    const job = makeJob();

    const report = expectOk(await run(job));

    expect(report).toEqual({ processed: 2, failed: 0 });
    expect(tasks.saved.map((t) => t.uuid)).toEqual([released.uuid]);
    expect(tasks.restored(released.uuid)?.snapshot()).toEqual({
      ...released,
      assignment: undefined,
      updatedAt: T1,
      version: 1,
    });
    expect(ctx.published.map((e) => [e.name, e.payload])).toEqual([
      [
        'todo.task.unassigned',
        { taskId: released.uuid, ownerId: OWNER, assigneeId: GONE },
      ],
    ]);
    expect(
      users.received.map((c) => [c.def, c.input, c.caller.from, c.trace]),
    ).toEqual([
      [GetUserUcDef, { userId: ACTIVE }, job.ref, trace],
      [GetUserUcDef, { userId: GONE }, job.ref, trace],
    ]);
  });

  it('повторный прогон — снятая задача не выбрана, записей и событий нет', async () => {
    tasks.seed(row(GONE));
    const job = makeJob();
    expectOk(await run(job));
    const before = [...tasks.saved];
    const sent = ctx.published.length;

    expect(expectOk(await run(job))).toEqual({ processed: 0, failed: 0 });
    expect(tasks.saved).toEqual(before);
    expect(ctx.published).toHaveLength(sent);
  });

  it('users отказал по одной задаче — она не тронута, остальные сняты, сбой в логе', async () => {
    const unknown = row(UNKNOWN);
    const released = row(GONE);
    tasks.seed(unknown, released);

    const report = expectOk(await run());

    expect(report).toEqual({ processed: 1, failed: 1 });
    expect(tasks.restored(unknown.uuid)?.snapshot()).toEqual(unknown);
    expect(tasks.restored(released.uuid)?.isAssignedTo(GONE)).toBe(false);
    expect(ctx.logs).toContainEqual(
      expect.objectContaining({
        level: 'error',
        source: 'releaseInactiveAssignees',
      }),
    );
  });

  it('сбой записи одной задачи — остальные сняты', async () => {
    const broken = row(GONE);
    const fine = row(GONE);
    tasks.seed(broken, fine);
    tasks.failOn(broken.uuid);

    const report = expectOk(await run());

    expect(report).toEqual({ processed: 1, failed: 1 });
    expect(tasks.restored(broken.uuid)?.isAssignedTo(GONE)).toBe(true);
    expect(tasks.restored(fine.uuid)?.isAssignedTo(GONE)).toBe(false);
  });

  it('выборка отдала задачу без исполнителя — запись сбойная, не успех', async () => {
    const { assignment: _, ...free } = row(GONE);
    tasks.findOpenAssigned = async () => [TaskAr.restore(free)];

    expect(expectOk(await run())).toEqual({ processed: 0, failed: 1 });
    expect(users.received).toEqual([]);
    expect(ctx.logs).toContainEqual(
      expect.objectContaining({
        level: 'error',
        source: 'releaseInactiveAssignees',
      }),
    );
  });
});
