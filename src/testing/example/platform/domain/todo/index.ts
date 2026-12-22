// Публичный API учебного модуля todo для своего пакета реализации
// (`example/backend/todo`): контракт (с Ar, Policy, правилами и Def реакций и
// задач), state, ArDef и DCS. Другие модули импортируют только `contract.ts`.

export { AssigneeReleaseDcs } from './assignee-release.dcs';
export * from './contract';
export * from './state';
export {
  type CreateTask,
  TaskArDef,
  type TaskError,
} from './task/task.ar';
export { TASK_BATCH_LIMIT } from './task/uc/complete-tasks.uc';
export { TaskCompletionDcs } from './task-completion.dcs';
export { TaskReleaseDcs } from './task-release.dcs';
export type { TaskRelease } from './task-release.types';
