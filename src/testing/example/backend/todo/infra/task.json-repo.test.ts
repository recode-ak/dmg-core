import { describe, expect, it } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  TaskAr,
  type TaskState,
} from '#core/testing/example/platform/domain/todo/index';
import { expectOk, RepoContract, useTempDir } from '#core/testing/index';
import type { TaskRepo } from '../task/task.repo';
import { TaskRepoFake } from '../task/task.repo.fake';
import { OWNER, row, T0, taskQueries } from '../task/task.repo.test-kit';
import { TaskJsonRepo } from './task.json-repo';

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
  queries: taskQueries,
}).describe();
