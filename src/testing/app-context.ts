import type { AppContext, AppMode } from '../app/context';
import type { EventEnvelope } from '../app/events/event-envelope';
import { InProcInbox } from '../app/events/inbox';
import { InProcOutbox } from '../app/events/outbox';
import type { OperationLog } from '../app/oplog/operation-record';
import { InProcReplayStore } from '../app/replay/replay-store';
import type { Timestamp } from '../kernel/time/timestamp';
import { RecordingBus } from './memory-bus';
import { type LogRecord, MemoryLogger } from './memory-logger';
import { MemoryOperationLog } from './memory-operation-log';

/** Момент часов тестового контекста по умолчанию. */
export const TEST_NOW: Timestamp = Date.UTC(2026, 0, 1);

/**
 * Части тестового контекста, общие для `testAppContext` и мира тестов: часы
 * на `at` с переводом `setNow`, `MemoryLogger` с записями `logs`, лог
 * операций в памяти. Шину каждый берёт свою.
 */
export function testParts(at: Timestamp = TEST_NOW) {
  let now = at;
  const clock = (): Timestamp => now;
  const setNow = (next: Timestamp): void => {
    now = next;
  };
  const logs: LogRecord[] = [];
  const logger = new MemoryLogger(logs);
  const oplog = new MemoryOperationLog();
  return { clock, setNow, logger, logs, oplog };
}

/**
 * Контекст приложения для тестов прикладного слоя: опубликованное — в
 * `published`, лог операций — в `oplog.records`, outbox/inbox/replay
 * in-proc; часы стоят на `at`, `setNow` их переводит. `options.oplog` —
 * подмена лога (тогда `oplog` пуст).
 */
export function testAppContext(
  options: {
    readonly mode?: AppMode;
    readonly at?: Timestamp;
    readonly oplog?: OperationLog;
  } = {},
) {
  const published: EventEnvelope[] = [];
  const { clock, setNow, logger, logs, oplog } = testParts(options.at);
  const bus = new RecordingBus(published);
  const app: AppContext = {
    bus,
    outbox: new InProcOutbox(bus),
    inbox: new InProcInbox(),
    replay: new InProcReplayStore({ clock }),
    clock,
    logger,
    mode: options.mode ?? 'test',
    oplog: options.oplog ?? oplog,
  };
  return { app, published, logs, oplog, setNow };
}
