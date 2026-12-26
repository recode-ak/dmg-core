import { SqliteStore } from '#core/app/sqlite/index';
import {
  TaskAr,
  type TaskState,
  TodoModuleDef,
} from '#core/testing/example/platform/domain/todo/index';
import { expectOk, RepoContract } from '#core/testing/index';
import type { TaskRepo } from '../task/task.repo';
import { TaskRepoFake } from '../task/task.repo.fake';
import { OWNER, T0, taskQueries } from '../task/task.repo.test-kit';
import { TaskSqliteRepo } from './task.sqlite-repo';

new RepoContract<TaskAr, TaskState, TaskRepo>({
  name: 'TaskSqliteRepo',
  real: (path) =>
    new TaskSqliteRepo(
      new SqliteStore({ path, modules: [TodoModuleDef], clock: () => T0 }),
    ),
  fake: () => new TaskRepoFake(),
  sample: (uuid) =>
    expectOk(TaskAr.create({ uuid, ownerId: OWNER, title: 'Хлеб' }, T0)),
  restore: TaskAr.restore,
  queries: taskQueries,
}).describe();
