import { AgentManifest } from '#core/agent/index';
import {
  ListAssignedTasksUcDef,
  ListTasksUcDef,
} from '../platform/domain/todo/contract';
import { GetUserUcDef } from '../platform/domain/users/contract';

/** Что открыто агенту учебного приложения и куда ведут его ответы. */
export const AgentExampleManifest = AgentManifest.define({
  operations: [ListTasksUcDef, ListAssignedTasksUcDef, GetUserUcDef],
  places: { tasks: 'Список задач' },
});
