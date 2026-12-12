import {
  JobFromDef,
  type JobReport,
  type JobRun,
} from '#core/app/job/job-from-def';
import type { UnitOfWork } from '#core/app/uow/unit-of-work';
import { ok } from '#core/kernel/result/result';
import type { Trace } from '#core/kernel/trace/trace';
import type { TodoDeps } from '#core/testing/example/backend/todo/todo.module';
import {
  AssigneeReleaseDcs,
  ReleaseInactiveAssigneesJobDef,
  type TaskAr,
  type TodoModuleDef,
} from '#core/testing/example/platform/domain/todo/index';
import { GetUserUcDef } from '#core/testing/example/platform/domain/users/contract';

/**
 * Сверка исполнителей с `users`: выборка — открытые задачи с исполнителем,
 * на каждую — `this.call(GetUserUcDef)` от `SystemCaller` задания; решение
 * над ответом — `AssigneeReleaseDcs` (API-01), Job регистрирует изменённую.
 * Отказ `users` — ответ шага как есть: запись сбойная.
 */
export class ReleaseInactiveAssigneesJob extends JobFromDef<
  typeof ReleaseInactiveAssigneesJobDef,
  TodoDeps
> {
  constructor(deps: TodoDeps, module: typeof TodoModuleDef) {
    super(ReleaseInactiveAssigneesJobDef, deps, module);
  }

  protected async run(job: JobRun): Promise<JobReport> {
    const assigned = await this.resolve.tasks.findOpenAssigned();
    return job.forEach(assigned, (task, uow) =>
      this.reconcile(task, uow, job.trace),
    );
  }

  private async reconcile(task: TaskAr, uow: UnitOfWork, trace: Trace) {
    const userId = task.assigneeId;
    if (userId === undefined) {
      throw new Error(`findOpenAssigned: задача ${task.uuid} без исполнителя`);
    }
    const assignee = await this.call(
      GetUserUcDef,
      { userId },
      this.caller,
      trace,
    );
    if (!assignee.ok) return assignee;
    const released = new AssigneeReleaseDcs(task, assignee.value).release(
      this.now(),
    );
    if (!released.ok) return released;
    if (released.value) uow.register(task, this.resolve.tasks);
    return ok();
  }
}
