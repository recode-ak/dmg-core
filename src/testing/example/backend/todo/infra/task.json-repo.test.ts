import { describe, expect, it } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  TaskAr,
  type TaskState,
} from '#core/testing/example/platform/domain/todo/index';
import {
  expectOk,
  RepoContract,
  testUuid,
  useTempDir,
} from '#core/testing/index';
import type { TaskRepo } from '../task/task.repo';
import { TaskRepoFake } from '../task/task.repo.fake';
import { TaskJsonRepo } from './task.json-repo';

const OWNER = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
const USER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const STRANGER = '1c7a3d2f-9b5e-4a4c-8d3f-2e6b8c0f4a21';
const T0 = Date.UTC(2026, 9, 1);
const U1 = testUuid(1);
const U2 = testUuid(2);
const U3 = testUuid(3);
const U4 = testUuid(4);
const U5 = testUuid(5);

const row = (
  uuid: string,
  status: TaskState['status'],
  ownerId = OWNER,
  assigneeId?: string,
): TaskState => ({
  uuid,
  ownerId,
  title: 'Задача',
  status,
  createdAt: T0,
  updatedAt: T0,
  version: 0,
  ...(assigneeId && { assignment: { assigneeId, assignedAt: T0 } }),
});

// Запись, положенная заглавными до того, как `F.uuid` стал отдавать строчные.
describe('TaskJsonRepo: uuid заглавными в файле', () => {
  const files = useTempDir('task-json-repo-case-');
  const stored = 'abcdef01-2345-4abc-8def-abcdef012345';

  it('находится по строчному и при записи ложится строчными', async () => {
    const path = join(files().path, 'tasks.json');
    writeFileSync(
      path,
      JSON.stringify([
        { ...row(stored.toUpperCase(), 'open', OWNER.toUpperCase()) },
      ]),
    );
    const repo = new TaskJsonRepo(path);

    const found = await repo.findById(stored);
    expect(found?.uuid).toBe(stored);
    expect(await repo.findActiveByOwner(OWNER)).toHaveLength(1);
    if (!found) return;
    await repo.save(found);

    const text = readFileSync(path, 'utf8');
    expect(text).toContain(stored);
    expect(text).not.toContain(stored.toUpperCase());
    expect(JSON.parse(text)).toHaveLength(1);
  });
});

new RepoContract<TaskAr, TaskState, TaskRepo>({
  name: 'TaskJsonRepo',
  real: (path) => new TaskJsonRepo(path),
  fake: () => new TaskRepoFake(),
  sample: (uuid) =>
    expectOk(TaskAr.create({ uuid, ownerId: OWNER, title: 'Хлеб' }, T0)),
  restore: TaskAr.restore,
  queries: [
    {
      name: 'findActiveByOwner',
      rows: [
        row(U1, 'open'),
        row(U2, 'done'),
        row(U3, 'archived'),
        row(U4, 'open', STRANGER),
      ],
      ask: (repo) => repo.findActiveByOwner(OWNER),
      expect: [U1, U2],
    },
    {
      name: 'findActiveByAssignee',
      rows: [
        row(U1, 'open', OWNER, USER),
        row(U2, 'archived', OWNER, USER),
        row(U3, 'open', USER),
        row(U4, 'open', OWNER, STRANGER),
        row(U5, 'done', OWNER, USER),
      ],
      ask: (repo) => repo.findActiveByAssignee(USER),
      expect: [U1, U5],
    },
    {
      name: 'findDone',
      rows: [row(U1, 'open'), row(U2, 'done'), row(U3, 'archived')],
      ask: (repo) => repo.findDone(),
      expect: [U2],
    },
    {
      name: 'findOpenAssigned',
      rows: [
        row(U1, 'open', OWNER, USER),
        row(U2, 'open'),
        row(U3, 'done', OWNER, USER),
        row(U4, 'archived', OWNER, USER),
        row(U5, 'open', USER, STRANGER),
      ],
      ask: (repo) => repo.findOpenAssigned(),
      expect: [U1, U5],
    },
    {
      name: 'findActiveByParticipant',
      rows: [
        row(U1, 'open', USER),
        row(U2, 'done', USER, USER),
        row(U3, 'open', OWNER, USER),
        row(U4, 'archived', USER, USER),
        row(U5, 'open', OWNER, STRANGER),
      ],
      ask: (repo) => repo.findActiveByParticipant(USER),
      expect: [U1, U2, U3],
      on: 'real',
    },
  ],
}).describe();
