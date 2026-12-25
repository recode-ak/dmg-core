import * as v from 'valibot';
import { AggregateDef, BaseEntityFields, EventDef, EventReactionDef, F, ModuleDef } from '../../../../src/index.ts';
export const TaskEvents = EventDef.define('tasks.task', {
  due: { label: 'Срок', description: 'Срок подошёл.', exposed: true, payload: v.object({ n: F.int('Номер') }) },
});
const TaskAr = AggregateDef.define({ name: 'task', label: 'Задача', description: 'Задача.', state: v.object(BaseEntityFields), events: TaskEvents, errors: {} });
export const ExternalTasks = ModuleDef.define({ name: 'tasks', label: 'Задачи', description: 'Чужой модуль.', external: true, dependsOn: [], aggregates: [TaskAr], useCases: [], reactions: [], jobs: [] });
const NoteAr = AggregateDef.define({ name: 'note', label: 'Весть', description: 'Весть.', state: v.object(BaseEntityFields), events: {}, errors: {} });
export const RemindEr = EventReactionDef.define({ name: 'remind', label: 'Напомнить', description: 'Напомнить.', aggregate: NoteAr, on: [TaskEvents.due], touches: [] , emits: []} as never) as never;
export const Bot = ModuleDef.define({ name: 'bot', label: 'Бот', description: 'Бот.', dependsOn: [ExternalTasks], aggregates: [NoteAr], useCases: [], reactions: [RemindEr], jobs: [] } as never) as never;
