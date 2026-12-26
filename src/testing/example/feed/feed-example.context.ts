import { join } from 'node:path';
import { type AppContext, type Logger, systemClock } from '#core/app/context';
import type { EventBus } from '#core/app/events/event-bus';
import { InProcEventBus } from '#core/app/events/in-proc-event-bus';
import { InProcInbox } from '#core/app/events/inbox';
import type { Outbox } from '#core/app/events/outbox';
import { ConsoleLogger } from '#core/app/logger/console-logger';
import { JsonlOperationLog } from '#core/app/oplog/jsonl-operation-log';
import { InProcReplayStore } from '#core/app/replay/replay-store';
import type { AppEnv, AppPorts } from '../runners/assembly/app.types';

/**
 * Контекст обеих сборок. Они различаются только `outbox`: издатель пишет ещё
 * и в ленту.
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
