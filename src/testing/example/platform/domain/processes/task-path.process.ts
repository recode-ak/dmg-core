import { ProcessDef } from '#core/domain/process/process-def';
import { ExampleActors } from '../example.actors';
import {
  ArchiveDoneTasksJobDef,
  AssignTaskUcDef,
  CompleteTasksUcDef,
  CompleteTaskUcDef,
  CreateTaskUcDef,
} from '../todo/contract';
import { TaskReleaseProcessDef } from './task-release.process';

/**
 * Путь задачи: верхний процесс учебного приложения. Начало — первый этап
 * (D-168).
 */
export const TaskPathProcessDef = ProcessDef.define({
  name: 'task-path',
  label: 'Путь задачи',
  description: 'От записи в список до архива.',
  actors: ExampleActors,
  outcomes: { archived: 'Задача в архиве' },
  stages: {
    written: {
      label: 'Записывает задачу',
      description: 'Владелец добавляет задачу в список и решает, чья она.',
      who: ['owner'],
      operations: [CreateTaskUcDef],
      next: [
        { when: 'делает сам', to: 'work' },
        { when: 'поручает другому', to: 'agreed' },
      ],
    },
    agreed: {
      label: 'Договаривается с исполнителем',
      description: 'Разговор вне программы: согласен ли человек взять задачу.',
      who: ['owner', 'assignee'],
      outside: true,
      next: [
        { when: 'согласен', to: 'assigned' },
        { when: 'отказался', to: 'work' },
      ],
    },
    assigned: {
      label: 'Назначает исполнителя',
      description: 'Назначить можно заново, пока задача открыта.',
      who: ['owner'],
      operations: [AssignTaskUcDef],
      next: [
        { when: 'назначена', to: 'work' },
        { when: 'выбрал другого', to: 'assigned' },
      ],
    },
    work: {
      label: 'Задача в работе',
      description: 'Её делают, пока не отметят выполненной.',
      who: ['owner', 'assignee'],
      operations: [CompleteTaskUcDef, CompleteTasksUcDef],
      nested: {
        process: TaskReleaseProcessDef,
        outcomes: { returned: { to: 'work' }, gone: { outcome: 'archived' } },
      },
      next: [{ when: 'выполнена', to: 'cleanup' }],
    },
    cleanup: {
      label: 'Программа убирает в архив',
      description: 'Раз в сутки, ночью.',
      who: ['program'],
      operations: [ArchiveDoneTasksJobDef],
      next: [{ when: 'убрана', outcome: 'archived' }],
    },
  },
});
