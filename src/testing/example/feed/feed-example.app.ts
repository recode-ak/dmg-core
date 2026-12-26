import { AppDef } from '#core/domain/contracts/app-def';
import { ModuleDef } from '#core/domain/contracts/module-def';
import {
  GetTaskAssigneeUcDef,
  TodoModuleDef,
} from '../platform/domain/todo/contract';
import { ExternalUsersModuleDef } from '../platform/domain/users/contract';

/** Имя приложения: им оно называет себя и шине, и командам сервиса. */
export const FEED_EXAMPLE_APP = 'example-tasks';

/**
 * `todo` над чужим `users`: отличается только `dependsOn`. В продукте Def
 * один и меняется строка `users/contract.ts`; здесь оба приложения живут в
 * одном дереве. Поля — по одному: разворот готового Def дал бы `label: string`,
 * и `createTodoModule` его не принял бы.
 */
export const FeedTodoModuleDef = ModuleDef.define({
  name: 'todo',
  label: 'Задачи',
  description: 'Учебный модуль DMG: личный список дел. Эталон для тестов core.',
  dependsOn: [ExternalUsersModuleDef],
  aggregates: TodoModuleDef.aggregates,
  useCases: TodoModuleDef.useCases,
  reactions: TodoModuleDef.reactions,
  jobs: TodoModuleDef.jobs,
});

/**
 * `todo` как сервис соседа (бот): открыт вопрос «кто исполнитель» и весть о
 * назначении.
 */
export const ExternalTodoModuleDef = ModuleDef.define({
  name: 'todo',
  label: 'Задачи',
  description: 'Учебный модуль DMG: личный список дел. Эталон для тестов core.',
  external: true,
  dependsOn: [],
  aggregates: TodoModuleDef.aggregates,
  useCases: [GetTaskAssigneeUcDef],
  reactions: [],
  jobs: [],
});

/** Задачи, а пользователи — сервис: те же модули, процессов нет. */
export const FeedExampleAppDef = AppDef.define({
  name: FEED_EXAMPLE_APP,
  label: 'Задачи с событиями соседа',
  description: 'Задачи пользователей; users — сервис, его события — шиной.',
  modules: [FeedTodoModuleDef, ExternalUsersModuleDef],
  processes: [],
});
