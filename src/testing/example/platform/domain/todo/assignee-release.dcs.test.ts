import { describe, expect, it } from 'bun:test';
import { expectErr, expectOk } from '#core/testing/index';
import { AssigneeReleaseDcs } from './assignee-release.dcs';
import { TaskAr } from './task/task.ar';
import type { TaskStatus } from './task/task.state';

const OWNER = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
const ASSIGNEE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const OTHER = '1c7a3d2f-9b5e-4a4c-8d3f-2e6b8c0f4a21';
const T0 = Date.UTC(2026, 9, 1);
const T1 = Date.UTC(2026, 9, 2);

const task = (status: TaskStatus = 'open') =>
  TaskAr.restore({
    uuid: crypto.randomUUID(),
    ownerId: OWNER,
    title: 'Задача',
    status,
    createdAt: T0,
    updatedAt: T0,
    version: 0,
    assignment: { assigneeId: ASSIGNEE, assignedAt: T0 },
  });

const release = (t: TaskAr, userId: string, active: boolean) =>
  new AssigneeReleaseDcs(t, { userId, active }).release(T1);

describe('AssigneeReleaseDcs.release — исполнитель по ответу users', () => {
  it('неактивный исполнитель — снят, задача изменена', () => {
    const t = task();
    expect(expectOk(release(t, ASSIGNEE, false))).toBe(true);
    expect(t.isAssignedTo(ASSIGNEE)).toBe(false);
  });

  it.each([
    ['активный исполнитель', ASSIGNEE, true],
    ['ответ о другом пользователе', OTHER, false],
  ] as const)('%s — без изменений', (_, userId, active) => {
    const t = task();
    expect(expectOk(release(t, userId, active))).toBe(false);
    expect(t.isAssignedTo(ASSIGNEE)).toBe(true);
    expect(t.version).toBe(0);
  });

  it('архивная задача — отказ Ar как есть', () => {
    expectErr(release(task('archived'), ASSIGNEE, false), 'TASK_ARCHIVED');
  });
});
