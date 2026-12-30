// Доставка своих событий реакциям (DISC-155) — над каждым хранилищем ядра.
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  spyOn,
  test,
} from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { ok } from '#core/kernel/result/result';
import { MemoryLogger } from '#core/testing/memory-logger';
import { testUuid } from '#core/testing/test-uuid';
import type { AppMode } from '../context';
import type { EventEnvelope } from '../events/event-envelope';
import { LONG_RUN_WARN_MS } from '../job/scheduled-job-runner';
import { ServiceUnavailable } from '../uow/repository';
import { ReactionDelivery, type ReactionRun } from './reaction-delivery';
import {
  type BoardAr,
  BoardErrors,
  BoardEvents,
  type Boards,
  boardsOf,
  Club,
  KINDS,
  noting,
  ProbeInbox,
  type Reactions,
  type Step,
} from './reaction-delivery.test-kit';

const on = BoardEvents.opened;
const LOST = 'Реакция club/r на событие club.board.opened не доведена';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'delivery-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const load = async (boards: Boards['repo'], n: number) =>
  (await boards.findById(testUuid(n))) as BoardAr;

/** Переписывает отметку события на доску 9. */
const copy: Step = (at) =>
  noting((at.event.payload as { note: string }).note, 9)(at);

/** Первые `times` вызовов бросают. */
const failing =
  (times: number, error: Error, then: Step): Step =>
  async (at) => {
    if (at.call <= times) throw error;
    return then(at);
  };

describe.each([...KINDS])('доставка реакций, %s', (kind) => {
  const clubOf = async (reactions: Reactions, mode?: AppMode) => {
    const club = new Club(boardsOf(kind, dir), reactions, mode);
    await club.seed(1, 2, 3, 9);
    return club;
  };

  test('десять реакций одного события на один агрегат — записаны все', async () => {
    const names = Array.from({ length: 10 }, (_, i) => `r${i}`);
    const club = await clubOf(
      Object.fromEntries(names.map((n) => [n, { on, step: noting(n, 1) }])),
    );
    await club.open(1);
    await club.bus.delivered();
    expect([...(await club.notes(1))].sort()).toEqual(names);
    // Первый отказ виден как всегда, «не доведена» — ни одной.
    expect(club.errors).toEqual(
      Array.from({ length: 9 }, () => 'Отказ: VERSION_CONFLICT'),
    );
  });

  test('три события одной команды в одну сводку — учтены все', async () => {
    const club = await clubOf({
      sum: {
        on,
        step: async ({ event, uow, boards }) => {
          const sum = await load(boards, 9);
          sum.note(event.aggregateId);
          uow.register(sum, boards);
          return ok();
        },
      },
    });
    await club.open(1, 2, 3);
    await club.bus.delivered();
    expect([...(await club.notes(9))].sort()).toEqual(
      [testUuid(1), testUuid(2), testUuid(3)].sort(),
    );
  });

  test('человек записал посреди реакции — обе записи на месте', async () => {
    const club = await clubOf({
      r: {
        on,
        step: async ({ uow, boards, call }) => {
          const board = await load(boards, 1);
          if (call === 1) await club.note(1, 'человек');
          board.note('r');
          uow.register(board, boards);
          return ok();
        },
      },
    });
    await club.open(1);
    await club.bus.delivered();
    expect(await club.notes(1)).toEqual(['человек', 'r']);
  });

  test('второй агрегат реакции заняли — повтор дописывает его, первый не меняет', async () => {
    const club = await clubOf({
      r: {
        on,
        step: async ({ uow, boards, call }) => {
          const [a, b] = [await load(boards, 2), await load(boards, 3)];
          if (call === 1) await club.note(3, 'человек');
          for (const board of [a, b]) {
            board.note('r');
            uow.register(board, boards);
          }
          return ok();
        },
      },
    });
    await club.open(1);
    await club.bus.delivered();
    expect(await club.notes(2)).toEqual(['r']);
    expect(await club.notes(3)).toEqual(['человек', 'r']);
  });

  test('сбой прошёл — реакция доведена, и цепочка за ней', async () => {
    const club = await clubOf({
      a: { on, step: failing(2, new Error('диск'), noting('a', 1)) },
      b: { on: BoardEvents.noted, step: noting('b', 2) },
    });
    await club.open(1);
    await club.bus.delivered();
    expect(await club.notes(1)).toEqual(['a']);
    expect(await club.notes(2)).toEqual(['b']);
  });

  test('первое событие отложено — второе ждёт, итог как при верном порядке', async () => {
    const club = await clubOf({
      r: { on: BoardEvents.noted, step: failing(2, new Error('диск'), copy) },
    });
    await club.note(1, 'раз');
    await club.note(1, 'два');
    await club.bus.delivered();
    expect(await club.notes(9)).toEqual(['раз', 'два']);
  });
});

describe('доставка реакций — порядок', () => {
  test('разные агрегаты и разные реакции друг друга не ждут', async () => {
    const gate = Promise.withResolvers<void>();
    const done: string[] = [];
    const step =
      (name: string): Step =>
      async ({ event }) => {
        const n = event.aggregateId === testUuid(1) ? 1 : 2;
        if (name === 'r' && n === 1) await gate.promise;
        done.push(`${name}${n}`);
        return ok();
      };
    const club = new Club(boardsOf('memory', dir), {
      r: { on, step: step('r') },
      s: { on, step: step('s') },
    });
    await club.seed(1, 2);
    await club.open(1, 2);
    await Bun.sleep(5);
    expect([...done].sort()).toEqual(['r2', 's1', 's2']);
    gate.resolve();
    await club.bus.delivered();
    expect(done.at(-1)).toBe('r1');
  });

  const queued = async (step: Step) => {
    const club = new Club(
      boardsOf('memory', dir),
      { r: { on: BoardEvents.noted, step } },
      'production',
    );
    await club.seed(1, 9);
    for (const note of ['раз', 'два', 'три']) await club.note(1, note);
    await Bun.sleep(5);
    return club;
  };

  test('остановка с очередью доводит всех ждущих', async () => {
    const club = await queued(failing(1, new Error('диск'), copy));
    expect(await club.notes(9)).toEqual([]);
    await club.off();
    expect(await club.notes(9)).toEqual(['раз', 'два', 'три']);
  });

  test('остановка с очередью при непрошедшем сбое — отказ по каждому', async () => {
    const club = await queued(
      failing(Number.POSITIVE_INFINITY, new ServiceUnavailable('polis'), copy),
    );
    await club.off();
    expect(club.calls.r).toBe(6);
    expect(club.errors).toEqual(
      Array.from(
        { length: 3 },
        () =>
          'Реакция club/r на событие club.board.noted не доведена: SERVICE_UNAVAILABLE',
      ),
    );
  });
});

describe('доставка реакций — исход', () => {
  const clubOf = async (step: Step, mode?: AppMode) => {
    const club = new Club(boardsOf('memory', dir), { r: { on, step } }, mode);
    await club.seed(1);
    return club;
  };
  const down = (times: number) =>
    failing(times, new ServiceUnavailable('polis'), noting('r', 1));

  test('сбой не проходит — повторы кончаются, в логе событие и реакция', async () => {
    const club = await clubOf(down(Number.POSITIVE_INFINITY));
    await club.open(1);
    await club.bus.delivered();
    expect(club.calls.r).toBe(5);
    expect(club.errors).toEqual([`${LOST}: SERVICE_UNAVAILABLE`]);
    expect(club.logger.records.at(-1)?.meta).toEqual({
      event: 'club.board.opened',
      eventId: expect.any(String),
      error: 'SERVICE_UNAVAILABLE',
    });
  });

  test('конфликт без конца — кончается и он', async () => {
    const club = await clubOf(async ({ uow, boards, call }) => {
      const board = await load(boards, 1);
      await club.note(1, `человек ${call}`);
      board.note('r');
      uow.register(board, boards);
      return ok();
    });
    await club.open(1);
    await club.bus.delivered();
    expect(club.calls.r).toBe(6);
    expect(club.errors).toEqual([
      'Отказ: VERSION_CONFLICT',
      `${LOST}: VERSION_CONFLICT`,
    ]);
  });

  test('отказ домена не повторяется', async () => {
    const club = await clubOf(async () => BoardErrors.CLOSED.err());
    await club.open(1);
    await club.bus.delivered();
    expect(club.calls.r).toBe(1);
    expect(club.errors).toEqual(['Отказ: BOARD_CLOSED']);
  });

  test('вне тестов между повторами — пауза', async () => {
    const timer = spyOn(globalThis, 'setTimeout');
    try {
      const club = await clubOf(down(1), 'production');
      await club.open(1);
      await club.bus.delivered();
      expect(timer.mock.calls.map(([, ms]) => ms)).toContain(1000);
      expect(await club.notes(1)).toEqual(['r']);
    } finally {
      timer.mockRestore();
    }
  });

  test('остановка ждёт начатую реакцию и вызванную её событием', async () => {
    const club = new Club(boardsOf('memory', dir), {
      a: {
        on,
        step: async (at) => {
          await Bun.sleep(10);
          return noting('a', 1)(at);
        },
      },
      b: { on: BoardEvents.noted, step: noting('b', 2) },
    });
    await club.seed(1, 2);
    await club.open(1);
    await club.off();
    expect(await club.notes(1)).toEqual(['a']);
    expect(await club.notes(2)).toEqual(['b']);
  });

  test('остановка обрывает паузу: последняя попытка — сразу', async () => {
    const club = await clubOf(down(1), 'production');
    await club.open(1);
    await Bun.sleep(5);
    await club.off();
    expect(await club.notes(1)).toEqual(['r']);
  });

  test('остановка, а сбой не прошёл — отказ в логе, а не молчание', async () => {
    const club = await clubOf(down(Number.POSITIVE_INFINITY), 'production');
    await club.open(1);
    await Bun.sleep(5);
    await club.off();
    expect(club.calls.r).toBe(2);
    expect(club.errors).toEqual([`${LOST}: SERVICE_UNAVAILABLE`]);
  });

  test('ждать некого — отписка сразу', async () => {
    const club = await clubOf(noting('r', 1));
    const done = club.off();
    await club.open(1);
    await done;
    await club.bus.delivered();
    expect(club.calls.r).toBeUndefined();
  });
});

/** Пропускает очередь микрозадач: таймеры поддельные, ждать их нечем. */
const flush = async () => {
  for (let i = 0; i < 200; i++) await null;
};

describe('доставка реакций — время', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  const clubOf = async (step: Step) => {
    const club = new Club(
      boardsOf('memory', dir),
      { r: { on, step } },
      'production',
    );
    await club.seed(1);
    jest.useFakeTimers();
    await club.open(1);
    await flush();
    return club;
  };

  test('паузы — 1 с, 5 с, 30 с, 2 мин', async () => {
    const club = await clubOf(
      failing(Number.POSITIVE_INFINITY, new Error('диск'), noting('r', 1)),
    );
    let calls = 1;
    for (const ms of [1000, 5000, 30_000, 120_000]) {
      jest.advanceTimersByTime(ms - 1);
      await flush();
      expect(club.calls.r).toBe(calls);
      jest.advanceTimersByTime(1);
      await flush();
      expect(club.calls.r).toBe(++calls);
    }
    expect(club.errors.at(-1)).toBe(`${LOST}: SERVER_INTERNAL`);
  });

  const warns = (club: Club) =>
    club.logger.records
      .filter(({ level }) => level === 'warn')
      .map(({ message }) => message);

  test('реакция дольше 10 минут — одно предупреждение', async () => {
    const gate = Promise.withResolvers<void>();
    const club = await clubOf(async () => {
      await gate.promise;
      return ok();
    });
    jest.advanceTimersByTime(LONG_RUN_WARN_MS - 1);
    expect(warns(club)).toEqual([]);
    jest.advanceTimersByTime(1);
    jest.advanceTimersByTime(LONG_RUN_WARN_MS * 3);
    expect(warns(club)).toEqual([
      'Реакция club/r на событие club.board.opened идёт дольше 10 мин: следующие события этого агрегата ждут',
    ]);
    gate.resolve();
    await club.bus.delivered();
  });

  test('кончилась в срок — предупреждения нет', async () => {
    const club = await clubOf(noting('r', 1));
    await club.bus.delivered();
    jest.advanceTimersByTime(LONG_RUN_WARN_MS);
    expect(warns(club)).toEqual([]);
  });
});

describe('доставка реакций — лог', () => {
  const run = async (step: Step) => {
    const club = new Club(boardsOf('memory', dir), { r: { on, step } });
    await club.seed(1);
    await club.open(1);
    await club.bus.delivered();
    return club.logger.records
      .filter(({ level }) => level !== 'debug')
      .map(({ level, message }) => `${level} ${message}`);
  };

  test.each([
    [
      'исключение',
      new Error('диск'),
      'error Непредвиденный сбой',
      'info Непредвиденный сбой',
    ],
    [
      'сервис',
      new ServiceUnavailable('polis'),
      `warn ${new ServiceUnavailable('polis').message}`,
      `info ${new ServiceUnavailable('polis').message}`,
    ],
  ])(
    '%s: первый отказ — как было, повторы и успех — info',
    async (_case, error, first, again) => {
      expect(await run(failing(2, error, noting('r', 1)))).toEqual([
        first,
        again,
        'info Реакция club/r на событие club.board.opened доведена с 3-й попытки',
      ]);
    },
  );

  test('не вышло: первый отказ, повторы и одна строка error', async () => {
    const down = failing(
      Number.POSITIVE_INFINITY,
      new Error('диск'),
      noting('r', 1),
    );
    expect(await run(down)).toEqual([
      'error Непредвиденный сбой',
      ...Array.from({ length: 4 }, () => 'info Непредвиденный сбой'),
      `error ${LOST}: SERVER_INTERNAL`,
    ]);
  });

  test('отказ домена на повторе — тоже «не доведена»', async () => {
    const step = failing(1, new Error('диск'), async () =>
      BoardErrors.CLOSED.err(),
    );
    expect(await run(step)).toEqual([
      'error Непредвиденный сбой',
      'error Отказ: BOARD_CLOSED',
      `error ${LOST}: BOARD_CLOSED`,
    ]);
  });
});

describe('доставка реакций — inbox', () => {
  const run = async (inbox: ProbeInbox, step: Step) => {
    const club = new Club(
      boardsOf('memory', dir),
      { r: { on, step } },
      'test',
      inbox,
    );
    await club.seed(1);
    await club.open(1);
    await club.bus.delivered();
    return club;
  };
  const down = (times: number) =>
    failing(times, new ServiceUnavailable('polis'), noting('r', 1));

  test('доставка занимается один раз на все попытки', async () => {
    const inbox = new ProbeInbox();
    await run(inbox, down(2));
    expect([inbox.claims, inbox.releases]).toEqual([1, 0]);
  });

  test('не доведена — доставка снята один раз', async () => {
    const inbox = new ProbeInbox();
    await run(inbox, down(Number.POSITIVE_INFINITY));
    expect([inbox.claims, inbox.releases]).toEqual([1, 1]);
  });

  test('release бросил — отказ не стал успехом', async () => {
    const inbox = new ProbeInbox({ release: true });
    const club = await run(inbox, down(Number.POSITIVE_INFINITY));
    expect(club.calls.r).toBe(5);
    expect(club.errors).toEqual([
      `${LOST}: SERVICE_UNAVAILABLE`,
      expect.stringContaining('Не удалось снять доставку'),
    ]);
  });

  test('claim занял и бросил — реакция не принята за повтор', async () => {
    const inbox = new ProbeInbox({ claim: 1 });
    const club = await run(inbox, noting('r', 1));
    expect(await club.notes(1)).toEqual(['r']);
    expect(inbox.claims).toBe(2);
  });

  test('claim бросает всегда — «не доведена», реакция не исполнялась', async () => {
    const inbox = new ProbeInbox({ claim: Number.POSITIVE_INFINITY });
    const club = await run(inbox, noting('r', 1));
    expect(club.calls.r).toBeUndefined();
    expect(inbox.releases).toBe(0);
    expect(club.errors.at(-1)).toBe(`${LOST}: SERVER_INTERNAL`);
  });
});

describe('доставка реакций — остановка и конфликт', () => {
  /** Конфликтует, пока человек пишет на доску: первые `times` вызовов. */
  const contested =
    (times: number): Step =>
    async ({ uow, boards, call }) => {
      const board = await load(boards, 1);
      if (call <= times) await board_(call);
      board.note('r');
      uow.register(board, boards);
      return ok();
    };
  let board_: (call: number) => Promise<unknown>;

  const clubOf = async (times: number) => {
    const club = new Club(boardsOf('memory', dir), {
      r: { on, step: contested(times) },
    });
    await club.seed(1);
    board_ = (call) => club.note(1, `человек ${call}`);
    return club;
  };

  test('конфликты на последних попытках не обрывают повторы', async () => {
    const club = await clubOf(3);
    await club.open(1);
    await club.off();
    expect(await club.notes(1)).toContain('r');
    expect(club.calls.r).toBe(4);
  });

  /** Сбой, затем `times` конфликтов; остановка — пока ждёт паузу. */
  const stopped = async (times: number) => {
    const club = new Club(
      boardsOf('memory', dir),
      {
        r: {
          on,
          step: failing(1, new Error('диск'), (at) => contested(times + 1)(at)),
        },
      },
      'production',
    );
    await club.seed(1);
    board_ = (call) => club.note(1, `человек ${call}`);
    await club.open(1);
    await Bun.sleep(5);
    await club.off();
    return club;
  };

  test('сбой, затем конфликты при остановке — доведена', async () => {
    const club = await stopped(2);
    expect(await club.notes(1)).toContain('r');
    expect(club.calls.r).toBe(4);
  });

  test('вечный конфликт после сбоя при остановке кончается', async () => {
    const club = await stopped(Number.POSITIVE_INFINITY);
    expect(club.calls.r).toBe(6);
    expect(club.errors.at(-1)).toBe(`${LOST}: VERSION_CONFLICT`);
  });

  test('вечный конфликт при остановке кончается', async () => {
    const club = await clubOf(Number.POSITIVE_INFINITY);
    await club.open(1);
    await club.off();
    expect(club.calls.r).toBe(6);
    expect(club.errors.at(-1)).toBe(`${LOST}: VERSION_CONFLICT`);
  });
});

describe('доставка реакций — причины в логе', () => {
  const levels = async (step: Step) => {
    const club = new Club(boardsOf('memory', dir), { r: { on, step } });
    await club.seed(1);
    await club.open(1);
    await club.bus.delivered();
    return club.logger.records
      .filter(({ level }) => level !== 'debug')
      .map(({ level, message, meta }) => {
        const cause = (meta as { message?: string } | undefined)?.message;
        return `${level} ${message}${cause ? `: ${cause}` : ''}`;
      });
  };
  const thrown =
    (...errors: readonly Error[]): Step =>
    async (at) => {
      const error = errors[at.call - 1] ?? errors.at(-1);
      throw error;
    };

  test('новое исключение с тем же кодом — error, повтор его — info', async () => {
    const [disk, full] = [new Error('диск'), new Error('ENOSPC')];
    expect(await levels(thrown(disk, full, disk, full))).toEqual([
      'error Непредвиденный сбой: диск',
      'error Непредвиденный сбой: ENOSPC',
      'info Непредвиденный сбой: диск',
      'info Непредвиденный сбой: ENOSPC',
      'info Непредвиденный сбой: ENOSPC',
      `error ${LOST}: SERVER_INTERNAL`,
    ]);
  });

  test('сервис после другой причины — тоже error', async () => {
    const down = new ServiceUnavailable('polis');
    const log = await levels(
      failing(1, new Error('диск'), failing(3, down, noting('r', 1))),
    );
    expect(log.slice(0, 3)).toEqual([
      'error Непредвиденный сбой: диск',
      `error ${down.message}: ${down.message}`,
      `info ${down.message}: ${down.message}`,
    ]);
  });
});

describe('ReactionDelivery — очереди', () => {
  const delivery = (mode: AppMode = 'test', logger = new MemoryLogger()) =>
    new ReactionDelivery({ logger, mode });
  const event = (aggregateId: string) =>
    ({
      name: 'club.board.opened',
      eventId: `e-${aggregateId}`,
      aggregateId,
    }) as EventEnvelope;
  const ref = (name: string, module = 'club') =>
    ({ kind: 'eventReaction', module, name }) as const;
  const attempting = (attempt: ReactionRun['attempt']): ReactionRun => ({
    attempt,
    abandon: async () => {},
  });
  const conflict = (uuid: string) =>
    CoreErrors.VERSION_CONFLICT.err({ aggregate: 'board', uuid });
  const down = () => CoreErrors.SERVER_INTERNAL.err();

  /** Отказывает `errors` по разу, затем ждёт `gate` и доводит. */
  const script = (
    errors: readonly ReturnType<typeof down | typeof conflict>[],
    gate: Promise<void> = Promise.resolve(),
  ) => {
    const state = { calls: 0, done: false };
    const run = attempting(async () => {
      const error = errors[state.calls++];
      if (error !== undefined) return error;
      await gate;
      state.done = true;
      return ok();
    });
    return { state, run };
  };

  test('третье событие агрегата ждёт второе и после конца первого', async () => {
    const queue = delivery();
    const [first, second] = [
      Promise.withResolvers<void>(),
      Promise.withResolvers<void>(),
    ];
    const one = queue.run(ref('r'), event('a'), script([], first.promise).run);
    queue.run(ref('r'), event('a'), script([], second.promise).run);
    first.resolve();
    await one;
    const third = script([]);
    queue.run(ref('r'), event('a'), third.run);
    await Bun.sleep(5);
    expect(third.state.calls).toBe(0);
    second.resolve();
    await queue.settle();
    expect(third.state.done).toBe(true);
  });

  test('одноимённые реакции разных модулей друг друга не ждут', async () => {
    const queue = delivery();
    const gate = Promise.withResolvers<void>();
    queue.run(ref('r', 'one'), event('a'), script([], gate.promise).run);
    const other = script([]);
    queue.run(ref('r', 'two'), event('a'), other.run);
    await Bun.sleep(5);
    expect(other.state.done).toBe(true);
    gate.resolve();
    await queue.settle();
  });

  test('конфликты на разных агрегатах друг друга не ждут', async () => {
    const queue = delivery();
    const gate = Promise.withResolvers<void>();
    queue.run(ref('r'), event('a'), script([conflict('1')], gate.promise).run);
    const other = script([conflict('2')]);
    queue.run(ref('s'), event('b'), other.run);
    await Bun.sleep(5);
    expect(other.state.done).toBe(true);
    gate.resolve();
    await queue.settle();
  });

  test('повтор встаёт в очередь агрегата последнего конфликта', async () => {
    const queue = delivery();
    const gate = Promise.withResolvers<void>();
    queue.run(
      ref('holder'),
      event('h'),
      script([conflict('2')], gate.promise).run,
    );
    await Bun.sleep(5);
    const moved = script([conflict('1'), conflict('2')]);
    queue.run(ref('r'), event('a'), moved.run);
    await Bun.sleep(5);
    expect(moved.state.calls).toBe(2);
    gate.resolve();
    await queue.settle();
    expect(moved.state.done).toBe(true);
  });

  test('сбой после конфликта: при остановке — одна последняя попытка', async () => {
    const queue = delivery('production');
    const failed = script([conflict('1'), down(), down(), down(), down()]);
    queue.run(ref('r'), event('a'), failed.run);
    await Bun.sleep(5);
    await queue.settle();
    expect(failed.state.calls).toBe(3);
  });

  test('чередование конфликта и сбоя — не больше десяти попыток', async () => {
    const queue = delivery();
    const failed = script(
      Array.from({ length: 30 }, (_, i) => (i % 2 ? down() : conflict('1'))),
    );
    await queue.run(ref('r'), event('a'), failed.run);
    expect(failed.state.calls).toBe(10);
  });

  test('остановка ждёт и начатое во время остановки', async () => {
    const queue = delivery();
    const [first, late] = [
      Promise.withResolvers<void>(),
      Promise.withResolvers<void>(),
    ];
    queue.run(ref('r'), event('a'), script([], first.promise).run);
    let settled = false;
    const stop = queue.settle().then(() => {
      settled = true;
    });
    queue.run(ref('s'), event('b'), script([], late.promise).run);
    first.resolve();
    await Bun.sleep(5);
    expect(settled).toBe(false);
    late.resolve();
    await stop;
  });

  test('отработавшие очереди не копятся', async () => {
    const queue = delivery();
    queue.run(ref('r'), event('a'), script([conflict('1')]).run);
    queue.run(ref('r'), event('a'), script([]).run);
    await queue.settle();
    await Bun.sleep(0);
    expect(
      (queue as unknown as { turns: Map<string, unknown> }).turns.size,
    ).toBe(0);
  });

  test.each([
    [0, []],
    [1, ['Реакция club/r на событие club.board.opened доведена с 2-й попытки']],
  ])('отказов %i — строки «доведена»: %p', async (failures, lines) => {
    const logger = new MemoryLogger();
    const queue = delivery('test', logger);
    await queue.run(
      ref('r'),
      event('a'),
      script(Array.from({ length: failures }, down)).run,
    );
    expect(logger.records.map(({ message }) => message)).toEqual(lines);
  });

  test('логгер бросил на «не доведена» — доставка всё равно снята', async () => {
    const logger = new MemoryLogger();
    logger.error = () => {
      throw new Error('лог');
    };
    let abandoned = 0;
    const run = delivery('test', logger).run(ref('r'), event('a'), {
      attempt: async () => down(),
      abandon: async () => {
        abandoned++;
      },
    });
    await run.catch(() => {});
    expect(abandoned).toBe(1);
  });

  test('логгер бросил в таймере долгой реакции — процесс жив', async () => {
    jest.useFakeTimers();
    try {
      const logger = new MemoryLogger();
      logger.warn = () => {
        throw new Error('лог');
      };
      const gate = Promise.withResolvers<void>();
      const run = delivery('test', logger).run(
        ref('r'),
        event('a'),
        script([], gate.promise).run,
      );
      await flush();
      expect(() => jest.advanceTimersByTime(LONG_RUN_WARN_MS)).not.toThrow();
      gate.resolve();
      await run;
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('доставка реакций — причина при сбое claim', () => {
  test('claim бросает всегда — error один раз, повторы info', async () => {
    const club = new Club(
      boardsOf('memory', dir),
      { r: { on, step: noting('r', 1) } },
      'test',
      new ProbeInbox({ claim: Number.POSITIVE_INFINITY }),
    );
    await club.seed(1);
    await club.open(1);
    await club.bus.delivered();
    expect(club.errors).toEqual([
      'Непредвиденный сбой',
      `${LOST}: SERVER_INTERNAL`,
    ]);
  });
});
