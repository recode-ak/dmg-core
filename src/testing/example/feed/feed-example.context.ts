import { join } from 'node:path';
import * as v from 'valibot';
import { type AppContext, type Logger, systemClock } from '#core/app/context';
import type { EventBus } from '#core/app/events/event-bus';
import { InProcEventBus } from '#core/app/events/in-proc-event-bus';
import { InProcInbox } from '#core/app/events/inbox';
import type { Outbox } from '#core/app/events/outbox';
import { ConsoleLogger } from '#core/app/logger/console-logger';
import { JsonlOperationLog } from '#core/app/oplog/jsonl-operation-log';
import {
  CommandEndpoint,
  type EndpointApi,
} from '#core/app/remote/command-endpoint';
import { InProcReplayStore } from '#core/app/replay/replay-store';
import type { Command } from '#core/domain/contracts/command';
import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import { Caller } from '#core/kernel/caller/caller';
import type { Trace } from '#core/kernel/trace/trace';
import type { AppUser } from '../platform/kernel/app-user';
import type { AppEnv, AppPorts } from '../runners/assembly/app.types';

/**
 * Контекст сборок `feed/`. Различаются они только `outbox`: издатель без базы
 * пишет события ещё и в файл исходящих.
 */
export function feedContext(
  env: Pick<AppEnv, 'mode' | 'dataDir'>,
  ports: AppPorts,
  outbox: (bus: EventBus, logger: Logger) => Outbox,
): AppContext {
  const logger = ports.logger ?? new ConsoleLogger();
  const bus = ports.bus ?? new InProcEventBus(logger);
  const clock = ports.clock ?? systemClock;
  return {
    bus,
    outbox: outbox(bus, logger),
    inbox: new InProcInbox(),
    replay: new InProcReplayStore({ clock }),
    clock,
    logger,
    mode: env.mode,
    oplog: new JsonlOperationLog(join(env.dataDir, 'oplog')),
  };
}

const Subject = v.object({ uuid: v.string() });

/** По сети приходит только `uuid`, а операции ждут `AppUser`: ролей нет. */
const withoutRoles = (subject: unknown): AppUser => ({
  uuid: v.parse(Subject, subject).uuid,
  hasRole: () => false,
});

/** Вход команд сервиса: открыто то, что названо в договорах `modules`. */
export function commandHandle(
  dispatch: (
    module: string,
    command: Command,
    caller: Caller<AppUser>,
    trace: Trace,
  ) => ReturnType<EndpointApi['dispatchByName']>,
  modules: readonly AnyModuleDef[],
  logger: Logger,
): (request: Request) => Promise<Response> {
  return new CommandEndpoint(
    {
      dispatchByName: (module, command, caller, trace) =>
        dispatch(
          module,
          command,
          Caller.fromJSON(caller.toJSON(), withoutRoles),
          trace,
        ),
    },
    modules,
    logger,
  ).handle;
}
