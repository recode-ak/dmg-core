import { describe, expect, test } from 'bun:test';
import type { EventEnvelope } from '../app/events/event-envelope';
import { InProcEventBus } from '../app/events/in-proc-event-bus';
import { TaskEvents } from './example/platform/domain/todo/task/task.events';
import { MemoryLogger } from './memory-logger';
import { SettlingBus } from './settling-bus';

const envelope = (name: string, eventId: string): EventEnvelope => ({
  name,
  payload: {},
  eventId,
  occurredAt: 0,
  aggregateId: 'a-1',
  cause: { kind: 'request', requestId: 'r-1' },
  correlationId: 'c-1',
});

/** Несколько шагов микрозадач: обработчик завершается не сразу. */
async function later(steps = 5): Promise<void> {
  for (let i = 0; i < steps; i++) await Promise.resolve();
}

function settling() {
  const logger = new MemoryLogger();
  return { logger, bus: new SettlingBus(new InProcEventBus(logger)) };
}

describe('SettlingBus над боевой шиной', () => {
  test('delivered() дожидается запущенных обработчиков', async () => {
    const { bus } = settling();
    const got: string[] = [];
    bus.subscribe(TaskEvents.created, async (e) => {
      await later();
      got.push(e.eventId);
    });

    bus.publish(envelope(TaskEvents.created.name, 'e-1'));
    expect(got).toEqual([]);
    await bus.delivered();

    expect(got).toEqual(['e-1']);
  });

  test('delivered() дожидается обработчиков, запущенных обработчиками', async () => {
    const { bus } = settling();
    const got: string[] = [];
    bus.subscribe(TaskEvents.created, async () => {
      await later();
      bus.publish(envelope(TaskEvents.completed.name, 'e-2'));
    });
    bus.subscribe(TaskEvents.completed, async (e) => {
      await later();
      got.push(e.eventId);
    });

    bus.publish(envelope(TaskEvents.created.name, 'e-1'));
    await bus.delivered();

    expect(got).toEqual(['e-2']);
  });

  test('отказ обработчика — в лог шины, delivered() не бросает, соседний отработал', async () => {
    const { bus, logger } = settling();
    const got: string[] = [];
    bus.subscribe(TaskEvents.created, async () => {
      await later();
      throw new Error('реакция упала');
    });
    bus.subscribe(TaskEvents.created, async (e) => {
      await later();
      got.push(e.eventId);
    });

    bus.publish(envelope(TaskEvents.created.name, 'e-1'));
    await bus.delivered();

    expect(got).toEqual(['e-1']);
    expect(
      logger.records.map(({ level, source, message }) => ({
        level,
        source,
        message,
      })),
    ).toEqual([
      {
        level: 'error',
        source: 'event-bus',
        message: `обработчик события ${TaskEvents.created.name} упал: реакция упала`,
      },
    ]);
  });

  test('idle: нет незабранных обработчиков', async () => {
    const { bus } = settling();
    bus.subscribe(TaskEvents.created, async () => {
      await later();
    });
    expect(bus.idle).toBe(true);

    bus.publish(envelope(TaskEvents.created.name, 'e-1'));
    expect(bus.idle).toBe(false);
    await bus.delivered();

    expect(bus.idle).toBe(true);
  });

  test('отписка — обработчик больше не зовётся', async () => {
    const { bus } = settling();
    const got: string[] = [];
    const off = bus.subscribe(TaskEvents.created, async (e) => {
      got.push(e.eventId);
    });

    off();
    bus.publish(envelope(TaskEvents.created.name, 'e-1'));
    await bus.delivered();

    expect(got).toEqual([]);
  });
});
