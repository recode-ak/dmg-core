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
import { ok } from '#core/kernel/result/result';
import { testUuid } from '#core/testing/test-uuid';
import type { AppMode } from '../context';
import { LONG_RUN_WARN_MS } from '../job/scheduled-job-runner';
import { ServiceUnavailable } from '../uow/repository';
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
      'info Отказ: BOARD_CLOSED',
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
