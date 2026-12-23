import { describe, expect, expectTypeOf, test } from 'bun:test';
import type { EventEnvelope } from '../app/events/event-envelope';
import { UserCaller } from '../kernel/caller/caller';
import { TEST_NOW } from './app-context';
import { AwaitingBus } from './awaiting-bus';
import { TaskArDef } from './example/platform/domain/todo/task/task.ar';
import { TaskEvents } from './example/platform/domain/todo/task/task.events';
import { MemoryLogger } from './memory-logger';
import { testUuid } from './test-uuid';
import { TestWorld, type WorldPorts, type WorldTimeExpr } from './test-world';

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
    await world.stop();
    await world.stop();
    expect(steps).toEqual(['app', `seed:${AT}`, 'start', 'stop']);
  });

  test('stop ждёт асинхронную остановку start', async () => {
    let stopped = false;
    const world = await TestWorld.create({
      app: plain,
      start: () => async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        stopped = true;
      },
    });
    await world.stop();
    expect(stopped).toBe(true);
  });

  test('повтор stop до конца остановки — то же ожидание', async () => {
    let stopped = false;
    const world = await TestWorld.create({
      app: plain,
      start: () => async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        stopped = true;
      },
    });
    const first = world.stop();
    await world.stop();
    expect(stopped).toBe(true);
    await first;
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

  test('awaiting возвращает отписку: снятый ожидающий не зовётся, повтор — без ошибки', async () => {
    const calls: string[] = [];
    const world = await TestWorld.create({ app: plain });
    const off = world.awaiting(async () => {
      calls.push('снятый');
    });
    world.awaiting(async () => {
      calls.push('живой');
    });
    await world.settled();
    off();
    off();
    await world.settled();
    expect(calls).toEqual(['снятый', 'живой', 'живой']);
  });

  test('один fn дважды — две регистрации: отписка снимает только свою', async () => {
    let calls = 0;
    const waiter = async () => {
      calls++;
    };
    const world = await TestWorld.create({ app: plain });
    const off = world.awaiting(waiter);
    world.awaiting(waiter);
    off();
    await world.settled();
    expect(calls).toBe(1);
  });

  test('снятие во время settled: ещё не звавшийся в круге не зовётся', async () => {
    const calls: string[] = [];
    const world = await TestWorld.create({ app: plain });
    world.awaiting(async () => {
      calls.push('первый');
      offSecond();
    });
    const offSecond = world.awaiting(async () => {
      calls.push('второй');
    });
    await world.settled();
    expect(calls).toEqual(['первый']);
  });

  test('ожидающий, добавленный во время settled, зовётся в том же круге', async () => {
    const calls: string[] = [];
    const world = await TestWorld.create({ app: plain });
    let added = false;
    world.awaiting(async () => {
      calls.push('первый');
      if (added) return;
      added = true;
      world.awaiting(async () => {
        calls.push('добавленный');
      });
    });
    await world.settled();
    expect(calls).toEqual(['первый', 'добавленный']);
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

describe('TestWorld — uuid человека от продукта (personUuid)', () => {
  const OLGA = testUuid(1);
  const ALIYA = testUuid(2);
  const persons = { olga: { uuid: OLGA }, aliya: { uuid: ALIYA } };
  const personUuid = (_key: string, person: { uuid: string }) => person.uuid;
  const caller = async (_app: unknown, uuid: string) =>
    new UserCaller({ uuid });

  test('person и as отдают uuid продукта; функция получает ключ и данные', async () => {
    const seen: unknown[] = [];
    const world = await TestWorld.create({
      app: plain,
      persons,
      personUuid: (key, person) => {
        seen.push([key, person]);
        return person.uuid;
      },
      caller,
    });
    expect(world.person('olga')).toEqual({
      key: 'olga',
      uuid: OLGA,
      data: persons.olga,
    });
    expect((await world.as('aliya')).subject()?.uuid).toBe(ALIYA);
    expect(seen).toEqual([
      ['olga', persons.olga],
      ['aliya', persons.aliya],
    ]);
  });

  test('person() с uuid продукта доступен в seed', async () => {
    let seeded = '';
    await TestWorld.create({
      app: plain,
      persons,
      personUuid,
      seed: async (w) => {
        seeded = w.person('olga').uuid;
      },
    });
    expect(seeded).toBe(OLGA);
  });

  test.each([undefined, '', 'olga', 42])(
    'вернула %p — исключение create() с ключом, сборки нет',
    async (value) => {
      let built = false;
      await expect(
        TestWorld.create({
          app: () => {
            built = true;
          },
          persons,
          personUuid: () => value as string,
        }),
      ).rejects.toThrow('«olga»');
      expect(built).toBe(false);
    },
  );

  test('один uuid у двух людей — исключение с обоими ключами', async () => {
    await expect(
      TestWorld.create({ app: plain, persons, personUuid: () => OLGA }),
    ).rejects.toThrow(/«olga».*«aliya»/);
  });

  test('uuid заглавными — строчными: as() и rows() сходятся', async () => {
    const lower = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
    const world = await TestWorld.create({
      app: plain,
      persons: { olga: persons.olga },
      personUuid: () => lower.toUpperCase(),
      caller,
    });
    const { uuid } = world.person('olga');
    const [row] = world.rows(TaskArDef, [
      { ...task(testUuid(3)), ownerId: lower.toUpperCase() },
    ]);
    expect(uuid).toBe(lower);
    expect((await world.as('olga')).subject()?.uuid).toBe(row?.ownerId);
  });

  test('uuid, отличные только регистром, — один uuid у двух людей', async () => {
    const lower = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
    await expect(
      TestWorld.create({
        app: plain,
        persons,
        personUuid: (key) => (key === 'olga' ? lower : lower.toUpperCase()),
      }),
    ).rejects.toThrow(/«olga».*«aliya»/);
  });

  test('функция бросила — её ошибка из create(), сборки нет', async () => {
    const error = new Error('нет uuid');
    let built = false;
    await expect(
      TestWorld.create({
        app: () => {
          built = true;
        },
        persons,
        personUuid: () => {
          throw error;
        },
      }),
    ).rejects.toBe(error);
    expect(built).toBe(false);
  });

  test('без persons функция не зовётся; person() бросает по ключу', async () => {
    let calls = 0;
    const world = await TestWorld.create({
      app: plain,
      personUuid: () => {
        calls++;
        return OLGA;
      },
    });
    expect(() => world.person('olga')).toThrow('olga');
    expect(calls).toBe(0);
  });

  test('непостоянная функция — один uuid на мир', async () => {
    const world = await TestWorld.create({
      app: plain,
      persons,
      personUuid: () => crypto.randomUUID(),
      caller,
    });
    const { uuid } = world.person('olga');
    expect(world.person('olga').uuid).toBe(uuid);
    expect((await world.as('olga')).subject()?.uuid).toBe(uuid);
  });

  test('ключ вне persons и ключ из прототипа — исключение', async () => {
    const world = await TestWorld.create({ app: plain, persons, personUuid });
    expect(() => world.person('ivan')).toThrow('ivan');
    expect(() => world.person('toString')).toThrow('toString');
  });

  test('человек, дописанный в persons после create(), — исключение, а не testUuid', async () => {
    const late: Record<string, { uuid: string }> = { ...persons };
    const world = await TestWorld.create({
      app: plain,
      persons: late,
      personUuid,
    });
    late.ivan = { uuid: testUuid(3) };
    expect(() => world.person('ivan')).toThrow(
      '«ivan» не было в persons при create()',
    );
  });

  test('поле раньше persons в литерале — тип данных выводится', async () => {
    const world = await TestWorld.create({
      app: plain,
      personUuid: (_key, person) => person.uuid,
      persons,
    });
    expectTypeOf(world.person('olga').data).toEqualTypeOf<{ uuid: string }>();
    expect(world.person('olga').uuid).toBe(OLGA);
  });

  test('мир с данными людей присваивается миру с неизвестными данными', async () => {
    const world = await TestWorld.create({ app: plain, persons, personUuid });
    const wide: TestWorld<{ ports: WorldPorts }, unknown> = world;
    expect(wide.person('olga').uuid).toBe(OLGA);
  });

  test('неверное объявление — ошибка tsc', () => {
    const optional: Record<string, { uuid?: string }> = {};
    const misuse = () => [
      TestWorld.create({
        app: plain,
        persons,
        // @ts-expect-error — опечатка в имени поля спеки
        personUid: personUuid,
      }),
      TestWorld.create({
        app: plain,
        persons,
        // @ts-expect-error — опечатка в поле данных
        personUuid: (_key, person) => person.uid,
      }),
      TestWorld.create({
        app: plain,
        persons: optional,
        // @ts-expect-error — uuid в данных необязателен
        personUuid: (_key, person) => person.uuid,
      }),
    ];
    expect(misuse).toBeFunction();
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
  test.each<[WorldTimeExpr, number]>([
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

  test('опечатка в смещении — ошибка tsc, а не бросок в тесте', async () => {
    const world = await TestWorld.create({ app: plain, at: AT });
    expectTypeOf<
      Parameters<typeof world.time>[0]
    >().toEqualTypeOf<WorldTimeExpr>();
    expectTypeOf<'T-2d'>().toExtend<WorldTimeExpr>();
    expectTypeOf<'T+120m'>().toExtend<WorldTimeExpr>();
    const typos = () => [
      // @ts-expect-error — единица заглавной
      world.time('T-2D'),
      // @ts-expect-error — типографский минус
      world.time('T−2d'),
      // @ts-expect-error — пробелы
      world.time('T - 2d'),
      // @ts-expect-error — пробел после знака
      world.time('T- 2d'),
      // @ts-expect-error — ведущий ноль: тип строже рантайма
      world.time('T-02d'),
      // @ts-expect-error — пробел перед единицей
      world.time('T-2 d'),
      // @ts-expect-error — единицы нет в наборе
      world.time('T-2y'),
      // @ts-expect-error — без числа
      world.time('T-d'),
      // @ts-expect-error — без опоры
      world.time('2d'),
      // @ts-expect-error — без знака
      world.time('T2d'),
      // @ts-expect-error — дробь
      world.time('T-1.5h'),
      // @ts-expect-error — экспонента
      world.time('T-1e3s'),
      // @ts-expect-error — произвольная строка
      world.time('вчера'),
      // @ts-expect-error — string шире выражения
      world.time('T-2d' as string),
    ];
    expect(typeof typos).toBe('function');
  });

  test.each([
    'вчера',
    'T-2y',
    'T-d',
    '2d',
    'T - 2d',
    'T-2D',
    'T−2d',
    'T-1.5h',
    // мимо типа: `${bigint}` принимает знак и префиксы 0x/0o/0b
    'T--2d',
    'T+-2d',
    'T-0x1fd',
    'T-0b11d',
  ])('%p мимо типа — исключение в рантайме', async (expr) => {
    const world = await TestWorld.create({ app: plain, at: AT });
    expect(() => world.time(expr as WorldTimeExpr)).toThrow('time');
  });

  test('значения мимо типа, которые рантайм отвергает: знак и префиксы проходят тип', () => {
    expectTypeOf<'T--2d'>().toExtend<WorldTimeExpr>();
    expectTypeOf<'T+-2d'>().toExtend<WorldTimeExpr>();
    expectTypeOf<'T-0x1fd'>().toExtend<WorldTimeExpr>();
    expectTypeOf<'T-0b11d'>().toExtend<WorldTimeExpr>();
  });
});
