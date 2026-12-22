import { ProcessDef } from '#core/domain/process/process-def';
import { ExampleActors } from '../example.actors';
import {
  ReleaseInactiveAssigneesJobDef,
  ReleaseRemovedUserTasksErDef,
} from '../todo/contract';
import { RemoveUserUcDef } from '../users/contract';

/**
 * Что происходит с задачами ушедшего: вложенный процесс пути задачи. Начало —
 * первый этап (D-168).
 */
export const TaskReleaseProcessDef = ProcessDef.define({
  name: 'task-release',
  label: 'Исполнитель ушёл',
  description: 'Не оставить задачу за тем, кого больше нет.',
  actors: ExampleActors,
  outcomes: { returned: 'Задача вернулась владельцу', gone: 'Владелец ушёл' },
  stages: {
    removal: {
      label: 'Учётную запись удаляют',
      description: 'Пользователь удаляет свою учётную запись.',
      who: ['assignee', 'owner'],
      operations: [RemoveUserUcDef],
      next: [{ when: 'запись удалена', to: 'release' }],
    },
    release: {
      label: 'Программа освобождает задачи',
      description: 'Сразу по событию; пропущенное догоняет ночная сверка.',
      who: ['program'],
      operations: [
        ReleaseRemovedUserTasksErDef,
        ReleaseInactiveAssigneesJobDef,
      ],
      next: [
        { when: 'ушёл исполнитель', outcome: 'returned' },
        { when: 'ушёл владелец', outcome: 'gone' },
      ],
    },
  },
});
