import { join } from 'node:path';
import { ApiApp } from '#core/app/api-app/api-app';
import type { ModuleFactory } from '#core/app/api-app/api-app.types';
import { type AppContext, systemClock } from '#core/app/context';
import { InProcEventBus } from '#core/app/events/in-proc-event-bus';
import { InProcInbox } from '#core/app/events/inbox';
import { InProcOutbox } from '#core/app/events/outbox';
import { ConsoleLogger } from '#core/app/logger/console-logger';
import { JsonlOperationLog } from '#core/app/oplog/jsonl-operation-log';
import { InProcReplayStore } from '#core/app/replay/replay-store';
import { TodoModuleDef } from '#core/testing/example/platform/domain/todo/contract';
import { UsersModuleDef } from '#core/testing/example/platform/domain/users/contract';
import { createTodoModule, TaskJsonRepo } from '../../backend/todo/index';
import { createUsersModule, UserMemoryRepo } from '../../backend/users/index';
import type { AppUser } from '../../platform/kernel/app-user';
import type { AppEnv, AppPorts } from './app.types';
import { AppCallerResolver } from './app-caller-resolver';

/**
 * Учебное приложение — корень сборки (D-50): по окружению строит контекст,
 * репозитории и модули `users` + `todo` (раскладку фасадов делает
 * `ApiApp`), отдаёт клиент `api` и резолвер `callers`. Раннер передаёт
 * окружение, строит `Trace` и вызывает `start()`.
 */
export class App {
  readonly api: ApiApp<AppUser>;
  readonly callers: AppCallerResolver;

  constructor(env: AppEnv, ports: AppPorts = {}) {
    const context = App.context(env, ports);
    const startedAt = context.clock();
    const userRepo = new UserMemoryRepo(
      env.users.map((uuid) => ({
        uuid,
        status: 'active' as const,
        createdAt: startedAt,
        updatedAt: startedAt,
        version: 0,
      })),
    );
    const taskRepo = new TaskJsonRepo(join(env.dataDir, 'tasks.json'));
    const modules: ModuleFactory<AppUser>[] = [
      {
        def: UsersModuleDef,
        create: (deps) => createUsersModule({ ...deps, users: userRepo }),
      },
      {
        def: TodoModuleDef,
        create: (deps) => createTodoModule({ ...deps, tasks: taskRepo }),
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
  start(): () => Promise<void> {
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
