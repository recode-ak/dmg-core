import { describe, expect, test } from 'bun:test';
import type { EventEnvelope } from '../app/events/event-envelope';
import { UserCaller } from '../kernel/caller/caller';
import { TEST_NOW } from './app-context';
import { AwaitingBus } from './awaiting-bus';
import { TaskArDef } from './example/platform/domain/todo/task/task.ar';
import { TaskEvents } from './example/platform/domain/todo/task/task.events';
import { MemoryLogger } from './memory-logger';
import { testUuid } from './test-uuid';
import { TestWorld, type WorldPorts } from './test-world';

const DAY = 24 * 60 * 60 * 1000;
const AT = Date.UTC(2026, 11, 13, 9, 0);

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

/** Сборка-заглушка: запоминает порты; реакции подписывает `start`. */
const plain = (ports: WorldPorts) => ({ ports });

const task = (uuid: string) => ({
  uuid,
  ownerId: testUuid('olga'),
  title: 'Хлеб',
  status: 'open' as const,
  createdAt: AT,
  updatedAt: AT,
  version: 0,
});

describe('TestWorld.create — порты и часы', () => {
  test('сборка получает AwaitingBus, MemoryLogger и часы на опоре', async () => {
    const world = await TestWorld.create({ app: plain, at: AT });
    expect(world.app.ports.bus).toBeInstanceOf(AwaitingBus);
    expect(world.app.ports.logger).toBeInstanceOf(MemoryLogger);
    expect(world.app.ports.clock()).toBe(AT);
    expect(world.now()).toBe(AT);
  });

  test('setNow переводит часы, которые видит сборка', async () => {
    const world = await TestWorld.create({ app: plain, at: AT });
    world.setNow(AT + DAY);
    expect(world.app.ports.clock()).toBe(AT + DAY);
    expect(world.now()).toBe(AT + DAY);
  });

  test('без опоры — TEST_NOW', async () => {
    const world = await TestWorld.create({ app: plain });
    expect(world.now()).toBe(TEST_NOW);
  });

  test('bus и logs мира — те же, что у сборки', async () => {
    const world = await TestWorld.create({ app: plain });
    expect(world.bus).toBe(world.app.ports.bus);
    world.app.ports.logger.info('мир', 'привет');
    expect(world.logs.map((r) => r.message)).toEqual(['привет']);
  });
});

describe('TestWorld.create — порядок: сборка → сев → запуск', () => {
  test('seed видит собранную сборку до start; stop — остановка start', async () => {
    const steps: string[] = [];
    const world = await TestWorld.create({
      app: (ports) => {
        steps.push('app');
        return { ports };
      },
      seed: async (w) => {
        steps.push(`seed:${w.app.ports.clock()}`);
      },
      start: () => {
        steps.push('start');
        return () => steps.push('stop');
      },
      at: AT,
    });
    expect(steps).toEqual(['app', `seed:${AT}`, 'start']);
    world.stop();
    world.stop();
    expect(steps).toEqual(['app', `seed:${AT}`, 'start', 'stop']);
  });
});

describe('TestWorld.settled', () => {
  test('ждёт цепочку реакций: реакция на событие публикует следующее', async () => {
    const got: string[] = [];
    const world = await TestWorld.create({
      app: plain,
      start: ({ ports }) => {
        const a = ports.bus.subscribe(TaskEvents.created, async () => {
          await later();
          ports.bus.publish(envelope(TaskEvents.completed.name, 'e-2'));
        });
        const b = ports.bus.subscribe(TaskEvents.completed, async (e) => {
          await later();
          got.push(e.eventId);
        });
        return () => {
          a();
          b();
        };
      },
    });
    world.bus.publish(envelope(TaskEvents.created.name, 'e-1'));
    await world.settled();
    expect(got).toEqual(['e-2']);
  });

  test('реакция бросила — settled бросает её ошибку', async () => {
    const world = await TestWorld.create({
      app: plain,
      start: ({ ports }) =>
        ports.bus.subscribe(TaskEvents.created, async () => {
          throw new Error('реакция упала');
        }),
    });
    world.bus.publish(envelope(TaskEvents.created.name, 'e-1'));
    await expect(world.settled()).rejects.toThrow('реакция упала');
  });

  test('ожидающий породил доставку — settled ждёт и её', async () => {
    const got: string[] = [];
    const world = await TestWorld.create({
      app: plain,
      start: ({ ports }) =>
        ports.bus.subscribe(TaskEvents.completed, async (e) => {
          await later();
          got.push(e.eventId);
        }),
    });
    let sent = false;
    world.awaiting(async () => {
      if (sent) return;
      sent = true;
      await later();
      world.bus.publish(envelope(TaskEvents.completed.name, 'e-9'));
    });
    await world.settled();
    expect(got).toEqual(['e-9']);
  });

  test('ожидающий зовётся после доставки шины: реакция уже отработала', async () => {
    const got: string[] = [];
    const seen: string[][] = [];
    const world = await TestWorld.create({
      app: plain,
      start: ({ ports }) =>
        ports.bus.subscribe(TaskEvents.created, async (e) => {
          await later();
          got.push(e.eventId);
        }),
    });
    world.awaiting(async () => {
      seen.push([...got]);
    });
    world.bus.publish(envelope(TaskEvents.created.name, 'e-1'));
    await world.settled();
    expect(seen[0]).toEqual(['e-1']);
  });

  test('ожидающие — по порядку регистрации; ошибка ожидающего — бросок', async () => {
    const order: string[] = [];
    const world = await TestWorld.create({ app: plain });
    world.awaiting(async () => {
      order.push('первый');
    });
    world.awaiting(async () => {
      order.push('второй');
      throw new Error('беседа не осела');
    });
    await expect(world.settled()).rejects.toThrow('беседа не осела');
    expect(order).toEqual(['первый', 'второй']);
  });

  test('мир не оседает больше 100 кругов — исключение', async () => {
    const world = await TestWorld.create({
      app: plain,
      start: ({ ports }) =>
        ports.bus.subscribe(TaskEvents.created, async () => {}),
    });
    world.awaiting(async () => {
      world.bus.publish(envelope(TaskEvents.created.name, 'e'));
    });
    await expect(world.settled()).rejects.toThrow('не оседает');
  });
});

describe('TestWorld — люди', () => {
  const persons = { olga: { name: 'Ольга' }, aliya: { name: 'Алия' } };

  test('person: uuid — testUuid(key), данные продукта как есть', async () => {
    const world = await TestWorld.create({ app: plain, persons });
    expect(world.person('olga')).toEqual({
      key: 'olga',
      uuid: testUuid('olga'),
      data: { name: 'Ольга' },
    });
  });

  test('as: Caller резолвера продукта по uuid человека', async () => {
    const world = await TestWorld.create({
      app: plain,
      persons,
      caller: async (_app, uuid) => new UserCaller({ uuid }),
    });
    const caller = await world.as('aliya');
    expect(caller.subject()?.uuid).toBe(testUuid('aliya'));
  });

  test('ключ вне persons — исключение в person и as', async () => {
    const world = await TestWorld.create({
      app: plain,
      persons,
      caller: async (_app, uuid) => new UserCaller({ uuid }),
    });
    expect(() => world.person('ivan')).toThrow('ivan');
    await expect(world.as('ivan')).rejects.toThrow('ivan');
  });

  test('caller без persons — людей нет: as бросает по ключу', async () => {
    const world = await TestWorld.create({
      app: plain,
      caller: async (_app, uuid) => new UserCaller({ uuid }),
    });
    await expect(world.as('olga')).rejects.toThrow('olga');
  });

  test('ключ из прототипа объекта — не человек', async () => {
    const world = await TestWorld.create({ app: plain, persons });
    expect(() => world.person('toString')).toThrow('toString');
  });

  test('as без резолвера — исключение', async () => {
    const world = await TestWorld.create({ app: plain, persons });
    await expect(world.as('olga')).rejects.toThrow('caller');
  });
});

describe('TestWorld.rows — снимки сева', () => {
  test('верные снимки — разобранными по схеме Def', async () => {
    const world = await TestWorld.create({ app: plain });
    const extra = { ...task(testUuid('task:bread')), junk: 1 };
    const rows = world.rows(TaskArDef, [extra as never]);
    expect(rows).toEqual([task(testUuid('task:bread'))]);
  });

  test('снимок не по схеме — исключение с именем Def и номером снимка', async () => {
    const world = await TestWorld.create({ app: plain });
    const broken = { ...task(testUuid('task:x')), status: 'nonsense' };
    expect(() =>
      world.rows(TaskArDef, [task(testUuid('task:ok')), broken as never]),
    ).toThrow(`${TaskArDef.name}: снимок 1`);
  });
});

describe('TestWorld.time — момент от опоры', () => {
  test.each([
    ['T', AT],
    ['T-2d', AT - 2 * DAY],
    ['T+3h', AT + 3 * 60 * 60 * 1000],
    ['T+30m', AT + 30 * 60 * 1000],
    ['T-10s', AT - 10 * 1000],
  ])('%s', async (expr, expected) => {
    const world = await TestWorld.create({ app: plain, at: AT });
    expect(world.time(expr)).toBe(expected);
  });

  test('опора, а не текущие часы: setNow на time не влияет', async () => {
    const world = await TestWorld.create({ app: plain, at: AT });
    world.setNow(AT + DAY);
    expect(world.time('T')).toBe(AT);
  });

  test.each(['вчера', 'T-2y', 'T-d', '2d', 'T - 2d'])(
    '%p — исключение',
    async (expr) => {
      const world = await TestWorld.create({ app: plain, at: AT });
      expect(() => world.time(expr)).toThrow('time');
    },
  );
});
