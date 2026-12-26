import type { ModuleDeps } from '#core/app/context';
import {
  ModuleFromDef,
  type ModuleMap,
} from '#core/app/module/module-from-def';
import { TodoModuleDef } from '#core/testing/example/platform/domain/todo/index';
import type { AppUser } from '../../platform/kernel/app-user';
import { ReleaseRemovedUserTasksEr } from './task/er/release-removed-user-tasks.er';
import { ArchiveDoneTasksJob } from './task/job/archive-done-tasks.job';
import { ReleaseInactiveAssigneesJob } from './task/job/release-inactive-assignees.job';
import type { TaskRepo } from './task/task.repo';
import { AssignTaskUc } from './task/uc/assign-task.uc';
import { CompleteTaskUc } from './task/uc/complete-task.uc';
import { CompleteTasksUc } from './task/uc/complete-tasks.uc';
import { CreateTaskUc } from './task/uc/create-task.uc';
import { GetTaskUc } from './task/uc/get-task.uc';
import { GetTaskAssigneeUc } from './task/uc/get-task-assignee.uc';
import { ListAssignedTasksUc } from './task/uc/list-assigned-tasks.uc';
import { ListTasksUc } from './task/uc/list-tasks.uc';

/** Резолвер модуля: зависимости фреймворка (`ModuleDeps`) + репозитории. */
export type TodoDeps = ModuleDeps & { readonly tasks: TaskRepo };

/** Карта «Def → класс» модуля todo (API-05). */
export const todoMap = {
  useCases: {
    createTask: CreateTaskUc,
    completeTask: CompleteTaskUc,
    listTasks: ListTasksUc,
    getTask: GetTaskUc,
    assignTask: AssignTaskUc,
    completeTasks: CompleteTasksUc,
    listAssignedTasks: ListAssignedTasksUc,
    getTaskAssignee: GetTaskAssigneeUc,
  },
  reactions: { releaseRemovedUserTasks: ReleaseRemovedUserTasksEr },
  jobs: {
    archiveDoneTasks: ArchiveDoneTasksJob,
    releaseInactiveAssignees: ReleaseInactiveAssigneesJob,
  },
} satisfies ModuleMap<typeof TodoModuleDef, TodoDeps, AppUser>;

/**
 * Модуль todo с зависимостями — для сборки приложения. `def` — тот же паспорт
 * с другими `dependsOn` (`users` чужим сервисом).
 */
export function createTodoModule(
  deps: TodoDeps,
  def: typeof TodoModuleDef = TodoModuleDef,
) {
  return new ModuleFromDef<typeof TodoModuleDef, TodoDeps, AppUser>(
    def,
    todoMap,
    deps,
  );
}
