import {
  type SqliteColumns,
  SqliteRepository,
  type SqliteStore,
} from '#core/app/sqlite/index';
import {
  TaskAr,
  TaskArDef,
} from '#core/testing/example/platform/domain/todo/index';
import type { TaskRepo } from '../task/task.repo';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS "task" (
    uuid TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    owner TEXT NOT NULL,
    assignee TEXT,
    state TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS task_owner ON "task" (owner);
  CREATE INDEX IF NOT EXISTS task_assignee ON "task" (assignee);
`;

/** Порядок выборок — порядок записи, а не индекса. */
const ORDER = 'ORDER BY rowid';

/**
 * Задачи в базе модуля: пишет фиксация `UoW` вместе с событиями. Выборки — по
 * столбцам-ключам; признак — вопросом Ar, а не условием по `status` (D-87).
 */
export class TaskSqliteRepo
  extends SqliteRepository<typeof TaskArDef, TaskAr>
  implements TaskRepo
{
  constructor(store: SqliteStore) {
    super(TaskArDef, store, SCHEMA, TaskAr.restore);
  }

  async findActiveByOwner(ownerId: string): Promise<TaskAr[]> {
    const owned = await this.found(`WHERE owner = ? ${ORDER}`, ownerId);
    return owned.filter((task) => task.isActive());
  }

  async findActiveByParticipant(userId: string): Promise<TaskAr[]> {
    const involved = await this.found(
      `WHERE owner = ? OR assignee = ? ${ORDER}`,
      userId,
      userId,
    );
    return involved.filter((task) => task.isActive());
  }

  async findActiveByAssignee(userId: string): Promise<TaskAr[]> {
    const assigned = await this.found(`WHERE assignee = ? ${ORDER}`, userId);
    return assigned.filter((task) => task.isActive());
  }

  async findDone(): Promise<TaskAr[]> {
    const all = await this.found(ORDER);
    return all.filter((task) => task.isDone());
  }

  async findOpenAssigned(): Promise<TaskAr[]> {
    const assigned = await this.found(`WHERE assignee IS NOT NULL ${ORDER}`);
    return assigned.filter((task) => task.isOpen());
  }

  protected columns(ar: TaskAr): SqliteColumns {
    return { owner: ar.ownerId, assignee: ar.assigneeId ?? null };
  }
}
