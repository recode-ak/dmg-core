import { join } from 'node:path';
import {
  type AgentLimits,
  type AgentModel,
  createAgentModule,
  OperationTools,
  QuestionJsonRepo,
  TalkMemoryRepo,
  type ToolSet,
} from '#core/agent/app/index';
import { AgentModuleDef } from '#core/agent/index';
import { ApiApp } from '#core/app/api-app/api-app';
import type { ModuleFactory } from '#core/app/api-app/api-app.types';
import { type AppContext, systemClock } from '#core/app/context';
import { InProcEventBus } from '#core/app/events/in-proc-event-bus';
import { InProcInbox } from '#core/app/events/inbox';
import { InProcOutbox } from '#core/app/events/outbox';
import { ConsoleLogger } from '#core/app/logger/console-logger';
import { JsonlOperationLog } from '#core/app/oplog/jsonl-operation-log';
import { InProcReplayStore } from '#core/app/replay/replay-store';
import { createTodoModule, TaskJsonRepo } from '../backend/todo/index';
import { createUsersModule, UserMemoryRepo } from '../backend/users/index';
import { TodoModuleDef } from '../platform/domain/todo/contract';
import { UsersModuleDef } from '../platform/domain/users/contract';
import type { AppUser } from '../platform/kernel/app-user';
import type { AppEnv, AppPorts } from '../runners/assembly/app.types';
import { AppCallerResolver } from '../runners/assembly/app-caller-resolver';
import { AgentExampleAppDef } from './agent-example.app';
import { AgentExampleManifest } from './agent-example.manifest';
import { AGENT_EXAMPLE_PROMPT } from './agent-example.prompt';

export type AgentExamplePorts = AppPorts & {
  readonly model: AgentModel;
  /** Наборы продукта — вдобавок к операциям приложения. */
  readonly sets?: readonly ToolSet<AppUser>[];
  readonly limits?: AgentLimits;
};

/** Пояс учебного приложения: у пользователей своего нет. */
const TIME_ZONE = 'Asia/Almaty';

/**
 * Учебное приложение с агентом — корень сборки: `users`, `todo` и `agent` из
 * пакета. Агенту открыты чтения из `AgentExampleManifest` с правами
 * спросившего.
 * @see src/testing/example/agent/agent-example.assembly.test.ts
 */
export class AgentExampleApp {
  readonly api: ApiApp<AppUser>;
  readonly callers: AppCallerResolver;

  constructor(env: AppEnv, ports: AgentExamplePorts) {
    const context = AgentExampleApp.context(env, ports);
    const startedAt = context.clock();
    const users = new UserMemoryRepo(
      env.users.map((uuid) => ({
        uuid,
        status: 'active' as const,
        createdAt: startedAt,
        updatedAt: startedAt,
        version: 0,
      })),
    );
    const tasks = new TaskJsonRepo(join(env.dataDir, 'tasks.json'));
    const operations = new OperationTools<AppUser>({
      app: AgentExampleAppDef,
      manifest: AgentExampleManifest,
      api: () => this.api,
    });
    const modules: ModuleFactory<AppUser>[] = [
      {
        def: UsersModuleDef,
        create: (deps) => createUsersModule({ ...deps, users }),
      },
      {
        def: TodoModuleDef,
        create: (deps) => createTodoModule({ ...deps, tasks }),
      },
      {
        def: AgentModuleDef,
        create: (deps) =>
          createAgentModule<AppUser>({
            ...deps,
            model: ports.model,
            prompt: AGENT_EXAMPLE_PROMPT,
            manifest: AgentExampleManifest,
            sets: [operations, ...(ports.sets ?? [])],
            asker: () => ({ name: 'Участник', timeZone: TIME_ZONE }),
            limits: ports.limits ?? { perMonth: 1000, timeZone: TIME_ZONE },
            talks: new TalkMemoryRepo(),
            questions: new QuestionJsonRepo(
              join(env.dataDir, 'agent-questions.json'),
            ),
          }),
      },
    ];
    this.api = new ApiApp(context, modules);
    this.callers = new AppCallerResolver(
      this.api,
      ports.delegations,
      context.clock,
    );
  }

  /** Подписывает реакции всех модулей; возвращает остановку. */
  start(): () => void {
    return this.api.subscribe();
  }

  private static context(env: AppEnv, ports: AppPorts): AppContext {
    const logger = ports.logger ?? new ConsoleLogger();
    const bus = ports.bus ?? new InProcEventBus(logger);
    const clock = ports.clock ?? systemClock;
    return {
      bus,
      outbox: new InProcOutbox(bus),
      inbox: new InProcInbox(),
      replay: new InProcReplayStore({ clock }),
      clock,
      logger,
      mode: env.mode,
      oplog: new JsonlOperationLog(join(env.dataDir, 'oplog')),
    };
  }
}
