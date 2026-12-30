import { join } from 'node:path';
import {
  ApiApp,
  type AppContext,
  ConsoleLogger,
  InProcEventBus,
  InProcInbox,
  InProcOutbox,
  InProcReplayStore,
  JsonlOperationLog,
  type ModuleFactory,
  systemClock,
} from 'dmg-core/app';
import type { AppUser } from '../../platform/kernel/app-user';
import type { AppEnv, AppPorts, CallerResolver } from './app.types';
import { AppCallerResolver } from './app-caller-resolver';
// gen:imports

/**
 * Приложение — корень сборки (D-50): по окружению строит контекст и модули
 * (раскладку фасадов по `dependsOn` делает `ApiApp`), отдаёт клиент `api`
 * и резолвер `callers`. Раннер передаёт окружение, строит `Trace` и
 * вызывает `start()`.
 */
export class App {
  readonly api: ApiApp<AppUser>;
  readonly callers: CallerResolver;

  constructor(env: AppEnv, ports: AppPorts = {}) {
    const context = App.context(env, ports);
    // Фабрики модулей — из входа пакета реализации src/backend/<m>/index.ts
    // с замыканием на репозитории. Вставляет `dmg-core gen module`
    // (Def — и в состав `AppDef`, `gen.appDef`), репозитории — `gen aggregate`.
    const modules: ModuleFactory<AppUser>[] = [
      // gen:modules
    ];
    this.api = new ApiApp(context, modules);
    this.callers = new AppCallerResolver();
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
