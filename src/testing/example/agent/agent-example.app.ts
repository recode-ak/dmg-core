import { AgentModuleDef } from '#core/agent/index';
import { AppDef } from '#core/domain/contracts/app-def';
import { TaskPathProcessDef } from '../platform/domain/processes/task-path.process';
import { TaskReleaseProcessDef } from '../platform/domain/processes/task-release.process';
import { TodoModuleDef } from '../platform/domain/todo/contract';
import { UsersModuleDef } from '../platform/domain/users/contract';

/**
 * Учебное приложение с агентом: модули `todo`, `users` и модуль `agent` из
 * пакета; файлов модуля `agent` у приложения нет.
 */
export const AgentExampleAppDef = AppDef.define({
  name: 'example-agent',
  label: 'Учебное приложение с агентом',
  description: 'Задачи пользователей и агент, который о них отвечает.',
  modules: [TodoModuleDef, UsersModuleDef, AgentModuleDef],
  processes: [TaskPathProcessDef, TaskReleaseProcessDef],
});
