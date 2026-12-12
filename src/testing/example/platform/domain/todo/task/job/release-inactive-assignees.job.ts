import { JobDef } from '#core/domain/contracts/job-def';
import { GetUserUcDef } from '#core/testing/example/platform/domain/users/contract';
import { TaskArDef } from '../task.ar';
import { TaskEvents } from '../task.events';

/**
 * Job с вызовом чужого модуля (`calls` — Def из контракта `users`, D-43):
 * догон реакции `releaseRemovedUserTasks` — пропущенное или сорвавшееся
 * `user.removed` не оставляет задачу за неактивным исполнителем.
 */
export const ReleaseInactiveAssigneesJobDef = JobDef.define({
  name: 'releaseInactiveAssignees',
  label: 'Вернуть задачи неактивных исполнителей',
  description:
    'Раз в сутки сверяет исполнителей открытых задач с модулем users и возвращает владельцам задачи, чей исполнитель неактивен.',
  schedule: { kind: 'dailyAt', hour: 4, minute: 0 },
  scans: [TaskArDef],
  calls: [GetUserUcDef],
  emits: [TaskEvents.unassigned],
});
