import { AppDef } from '#core/domain/contracts/app-def';
import { TaskPathProcessDef } from './processes/task-path.process';
import { TaskReleaseProcessDef } from './processes/task-release.process';
import { TodoModuleDef } from './todo/contract';
import { UsersModuleDef } from './users/contract';

/** Манифест учебного приложения (D-93): полный состав модулей и процессы. */
export const ExampleAppDef = AppDef.define({
  name: 'example',
  label: 'Учебное приложение',
  description: 'Задачи пользователей: модули todo и users.',
  modules: [TodoModuleDef, UsersModuleDef],
  processes: [TaskPathProcessDef, TaskReleaseProcessDef],
});
