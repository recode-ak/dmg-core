import type { ErrorOf } from '#core/kernel/errors/error-def';
import { ok, type Result } from '#core/kernel/result/result';
import type { Timestamp } from '#core/kernel/time/timestamp';
import type { UserActivity } from '#core/testing/example/platform/domain/users/contract';
import type { TaskAr } from './task/task.ar';
import type { TaskErrors } from './task/task.errors';

/**
 * Возврат задачи владельцу по ответу `users` (DOM-06): активность решает
 * `users`, задачу меняет `TaskAr`. Сервис не верит выборке вызывающего —
 * ответ не о текущем исполнителе задачи ничего не меняет.
 */
export class AssigneeReleaseDcs {
  constructor(
    private readonly task: TaskAr,
    private readonly assignee: UserActivity,
  ) {}

  /** Снимает неактивного исполнителя; `true` — задача изменена. */
  release(at: Timestamp): Result<boolean, ErrorOf<typeof TaskErrors.ARCHIVED>> {
    const { userId, active } = this.assignee;
    if (active || !this.task.isAssignedTo(userId)) return ok(false);
    const res = this.task.unassign(at);
    return res.ok ? ok(true) : res;
  }
}
