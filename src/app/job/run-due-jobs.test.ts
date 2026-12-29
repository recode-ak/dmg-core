import { afterEach, describe, expect, jest, spyOn, test } from 'bun:test';
import type { JobSchedule } from '#core/domain/contracts/job-def';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { ok } from '#core/kernel/result/result';
import { MemoryLogger } from '#core/testing/memory-logger';
import { InProcJobScheduler } from './in-proc-job-scheduler';
import { type JobRunRepo, MemoryJobRunRepo } from './job-run-repo';
import type { JobRunApi } from './job-scheduler';
import { jobDefOf, moduleOf, sleep, waitFor } from './job-scheduler.fixture';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Запас до срока по часам машины: заминка процесса его не съедает. */
const MARGIN = 500;
/** Четверг, 12:00 UTC. */
const NOON = Date.UTC(2026, 9, 1, 12);

const daily3 = { kind: 'dailyAt', hour: 3, minute: 0 } as const;
const daily4 = { kind: 'dailyAt', hour: 4, minute: 0 } as const;
const hourly = { kind: 'interval', intervalMs: HOUR } as const;

type RunResult = Awaited<ReturnType<JobRunApi['runJob']>>;
const DONE: RunResult = ok({ processed: 1, failed: 0 });

const active: InProcJobScheduler[] = [];
afterEach(async () => {
  await Promise.all(active.splice(0).map((s) => s.stop()));
  jest.restoreAllMocks();
});

/** Взведённые таймеры заданий: задержка от часа — не предупреждение и не `sleep`. */
function jobTimers() {
  const live = new Set<unknown>();
  const { setTimeout: arm, clearTimeout: disarm } = globalThis;
  spyOn(globalThis, 'setTimeout').mockImplementation(((
    fn: () => void,
    ms: number,
  ) => {
    const id = arm(fn, ms);
    if (ms >= HOUR) live.add(id);
    return id;
  }) as typeof setTimeout);
  spyOn(globalThis, 'clearTimeout').mockImplementation(((id: Timer) => {
    live.delete(id);
    disarm(id);
  }) as typeof clearTimeout);
  return live;
}

/** Планировщик на часах теста; `on` — исход прогона по имени задания. */
function setup(
  jobs: Record<string, JobSchedule>,
  on: (name: string) => RunResult | Promise<RunResult> = () => DONE,
  store: JobRunRepo = new MemoryJobRunRepo(),
) {
  let now = NOON;
  const ran: string[] = [];
  const scheduler = new InProcJobScheduler({
    api: {
      runJob: async (_module, job) => {
        ran.push(job.name);
        return on(job.name);
      },
    },
    modules: [
      moduleOf(
        'm',
        Object.entries(jobs).map(([name, at]) => jobDefOf(name, at)),
      ),
    ],
    clock: () => now,
    logger: new MemoryLogger(),
    store,
  });
  active.push(scheduler);
  return {
    scheduler,
    ran,
    store,
    shift: (ms: number) => {
      now += ms;
    },
    now: () => now,
  };
}

describe('InProcJobScheduler.runDueJobs', () => {
  test('идут только наступившие, по порядку Def; история — новый момент', async () => {
    const t = setup({
      late: daily4,
      early: daily3,
      weekly: { kind: 'weeklyAt', weekday: 1, hour: 3, minute: 0 },
    });
    t.scheduler.start();
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual([]);
    t.shift(DAY);
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual(['late', 'early']);
    expect(await t.store.getLastRunAt('early')).toBe(t.now());
    expect(await t.store.getLastRunAt('weekly')).toBeUndefined();
  });

  test('несколько пропущенных окон — один прогон; повтор без сдвига — ни одного', async () => {
    const t = setup({ early: daily3 });
    t.scheduler.start();
    t.shift(5 * DAY);
    await t.scheduler.runDueJobs();
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual(['early']);
  });

  test('мелкие сдвиги складываются: интервал без истории наступает', async () => {
    const t = setup({ hourly });
    t.scheduler.start();
    for (let i = 0; i < 5; i++) {
      t.shift(10 * MIN);
      await t.scheduler.runDueJobs();
    }
    expect(t.ran).toEqual([]);
    t.shift(10 * MIN);
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual(['hourly']);
  });

  test('сдвиг сразу после start, до чтения истории, окна не теряет', async () => {
    const store = new MemoryJobRunRepo();
    const slow: JobRunRepo = {
      getLastRunAt: async (name) => {
        await sleep(20);
        return store.getLastRunAt(name);
      },
      setLastRunAt: (name, at) => store.setLastRunAt(name, at),
    };
    const t = setup({ early: daily3 }, undefined, slow);
    t.scheduler.start();
    t.shift(DAY);
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual(['early']);
  });

  test('окно открылось, пока читалась история: таймер догоняет через стартовую задержку, runDueJobs — сразу', async () => {
    const delays: number[] = [];
    const real = globalThis.setTimeout;
    spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: () => void,
      ms: number,
    ) => {
      delays.push(ms);
      return real(fn, ms);
    }) as typeof setTimeout);
    const store = new MemoryJobRunRepo();
    // До окна интервала — 5 с, чтение идёт 10 с по часам.
    await store.setLastRunAt('hourly', NOON - HOUR + 5_000);
    const t = setup({ hourly }, undefined, {
      getLastRunAt: async (name) => {
        await null;
        t.shift(10_000);
        return store.getLastRunAt(name);
      },
      setLastRunAt: (name, at) => store.setLastRunAt(name, at),
    });
    t.scheduler.start();
    await sleep(10);
    expect(t.ran).toEqual([]);
    expect(delays).toContain(3 * MIN);
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual(['hourly']);
  });

  test('без истории окно, открывшееся за чтение, таймер не догоняет — ждёт следующего; runDueJobs берёт', async () => {
    const delays: number[] = [];
    const real = globalThis.setTimeout;
    spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: () => void,
      ms: number,
    ) => {
      delays.push(ms);
      return real(fn, ms);
    }) as typeof setTimeout);
    const store = new MemoryJobRunRepo();
    const t = setup({ early: daily3 }, undefined, {
      getLastRunAt: async (name) => {
        await null;
        // 12:00 → 03:00:05 следующих суток.
        t.shift(15 * HOUR + 5_000);
        return store.getLastRunAt(name);
      },
      setLastRunAt: (name, at) => store.setLastRunAt(name, at),
    });
    t.scheduler.start();
    await sleep(10);
    expect(delays).toContain(DAY - 5_000);
    expect(delays).not.toContain(3 * MIN);
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual(['early']);
  });

  // `runAtStart` без истории ждёт стартовую задержку, что бы ни говорило
  // расписание: окно, открывающееся раньше неё, `runDueJobs()` не берёт.
  const everyMinute = {
    kind: 'interval',
    intervalMs: MIN,
    runAtStart: true,
  } as const;

  /** Задержки взведённых таймеров. */
  function armed() {
    const delays: number[] = [];
    const real = globalThis.setTimeout;
    spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: () => void,
      ms: number,
    ) => {
      delays.push(ms);
      return real(fn, ms);
    }) as typeof setTimeout);
    return delays;
  }

  test('runAtStart без истории: вызов сразу после start не укорачивает стартовую задержку', async () => {
    const delays = armed();
    const t = setup({ every: everyMinute });
    t.scheduler.start();
    await t.scheduler.runDueJobs();
    expect(delays).toEqual([3 * MIN, 3 * MIN]);
    expect(t.ran).toEqual([]);
  });

  test('runAtStart без истории на сетке UTC: близкий узел задержку не укорачивает', async () => {
    const delays = armed();
    const t = setup({
      grid: { ...everyMinute, intervalMs: HOUR, alignUtc: true },
    });
    t.shift(-MIN);
    t.scheduler.start();
    await t.scheduler.runDueJobs();
    expect(delays).toEqual([3 * MIN, 3 * MIN]);
    expect(t.ran).toEqual([]);
  });

  test('runAtStart без истории: сдвиг меньше стартовой задержки прогона не даёт', async () => {
    const t = setup({ every: everyMinute });
    t.scheduler.start();
    t.shift(90_000);
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual([]);
    t.shift(90_000);
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual(['every']);
  });

  test('не наступившее ждёт срока по новым часам, а не прежней задержки', async () => {
    const t = setup({ early: daily3 });
    t.scheduler.start();
    // Таймер уже взведён по прежним часам: перевзвести должен второй вызов.
    await t.scheduler.runDueJobs();
    t.shift(15 * HOUR - MARGIN);
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual([]);
    // Часы теста стоят, таймер — по часам машины.
    await waitFor(() => t.ran.includes('early'));
  });

  test('сдвиг назад — ни одного прогона, задание ждёт своего срока', async () => {
    const t = setup({ early: daily3 });
    t.scheduler.start();
    t.shift(DAY);
    await t.scheduler.runDueJobs();
    t.shift(-DAY);
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual(['early']);
    t.shift(2 * DAY);
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual(['early', 'early']);
  });

  test('сдвиг назад: прежний таймер не срабатывает', async () => {
    const t = setup({ early: daily3 });
    t.shift(15 * HOUR - MARGIN);
    t.scheduler.start();
    await t.scheduler.runDueJobs();
    t.shift(-HOUR);
    await t.scheduler.runDueJobs();
    await sleep(MARGIN + 200);
    expect(t.ran).toEqual([]);
  });

  test('два вызова сразу — один прогон, оба дождались', async () => {
    const t = setup({ early: daily3 }, async () => {
      await sleep(20);
      return DONE;
    });
    t.scheduler.start();
    t.shift(DAY);
    await Promise.all([t.scheduler.runDueJobs(), t.scheduler.runDueJobs()]);
    expect(t.ran).toEqual(['early']);
    expect(await t.store.getLastRunAt('early')).toBe(t.now());
  });

  test('вызов во время прогона без нового сдвига — ждёт его, второго нет', async () => {
    const t = setup({ early: daily3 }, async () => {
      await sleep(20);
      return DONE;
    });
    t.scheduler.start();
    t.shift(DAY);
    const one = t.scheduler.runDueJobs();
    while (t.ran.length === 0) await sleep(1);
    await t.scheduler.runDueJobs();
    expect(await t.store.getLastRunAt('early')).toBe(t.now());
    await one;
    expect(t.ran).toEqual(['early']);
  });

  test('сдвиг во время прогона: окно не теряется — ещё один прогон после него', async () => {
    const gate = Promise.withResolvers<void>();
    let first = true;
    const t = setup({ early: daily3 }, async () => {
      if (first) {
        first = false;
        await gate.promise;
      }
      return DONE;
    });
    t.scheduler.start();
    t.shift(DAY);
    const one = t.scheduler.runDueJobs();
    while (t.ran.length === 0) await sleep(1);
    t.shift(DAY);
    const two = t.scheduler.runDueJobs();
    gate.resolve();
    await Promise.all([one, two]);
    expect(t.ran).toEqual(['early', 'early']);
    await t.scheduler.runDueJobs();
    expect(t.ran).toHaveLength(2);
  });

  test('сдвиг во время прогона, вызов после его конца: окно не теряется', async () => {
    const gate = Promise.withResolvers<void>();
    let first = true;
    const t = setup({ early: daily3 }, async () => {
      if (first) {
        first = false;
        await gate.promise;
      }
      return DONE;
    });
    t.scheduler.start();
    t.shift(DAY);
    const one = t.scheduler.runDueJobs();
    while (t.ran.length === 0) await sleep(1);
    t.shift(DAY);
    gate.resolve();
    await one;
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual(['early', 'early']);
    await t.scheduler.runDueJobs();
    expect(t.ran).toHaveLength(2);
  });

  // Второй сдвиг — на сутки вперёд или ровно на взятый прогоном срок.
  test.each([
    ...[0, 1, 2, 3, 4, 5, 6, 8, 10].map((ticks) => [ticks, DAY] as const),
    ...[1, 2, 3].map((ticks) => [ticks, 15 * HOUR] as const),
  ])(
    'вызов на конце прогона (микрозадач после записи истории: %d, сдвиг %d): окно не теряется',
    async (ticks, jump) => {
      const store = new MemoryJobRunRepo();
      let second: Promise<void> | undefined;
      const hooked: JobRunRepo = {
        getLastRunAt: (name) => store.getLastRunAt(name),
        setLastRunAt: (name, at) => {
          if (second === undefined) {
            t.shift(jump);
            second = (async () => {
              for (let i = 0; i < ticks; i++) await null;
              await t.scheduler.runDueJobs();
            })();
          }
          return store.setLastRunAt(name, at);
        },
      };
      const t = setup({ early: daily3 }, undefined, hooked);
      t.scheduler.start();
      t.shift(DAY);
      await t.scheduler.runDueJobs();
      await second;
      expect(t.ran).toEqual(['early', 'early']);
    },
  );

  test('вызов при стоящем повторном прогоне ждёт его, а не прошлый', async () => {
    const gates = [
      Promise.withResolvers<void>(),
      Promise.withResolvers<void>(),
    ];
    let n = 0;
    const t = setup({ early: daily3 }, async () => {
      await gates[n++]?.promise;
      return DONE;
    });
    t.scheduler.start();
    t.shift(DAY);
    const one = t.scheduler.runDueJobs();
    while (t.ran.length < 1) await sleep(1);
    t.shift(DAY);
    const two = t.scheduler.runDueJobs();
    await sleep(1);
    gates[0]?.resolve();
    while (t.ran.length < 2) await sleep(1);
    let settled = false;
    const three = t.scheduler.runDueJobs().then(() => {
      settled = true;
    });
    await sleep(10);
    expect(settled).toBe(false);
    gates[1]?.resolve();
    await Promise.all([one, two, three]);
  });

  test('у задания не больше одного таймера, а во время прогона — ни одного', async () => {
    const live = jobTimers();
    const gates = [
      Promise.withResolvers<void>(),
      Promise.withResolvers<void>(),
    ];
    let n = 0;
    const t = setup({ early: daily3 }, async () => {
      await gates[n++]?.promise;
      return DONE;
    });
    t.scheduler.start();
    await t.scheduler.runDueJobs();
    t.shift(MIN);
    await t.scheduler.runDueJobs();
    expect(live.size).toBe(1);

    t.shift(DAY);
    const one = t.scheduler.runDueJobs();
    while (t.ran.length < 1) await sleep(1);
    expect(live.size).toBe(0);
    const same = t.scheduler.runDueJobs();
    await sleep(1);
    expect(live.size).toBe(0);

    t.shift(DAY);
    const two = t.scheduler.runDueJobs();
    await sleep(1);
    gates[0]?.resolve();
    while (t.ran.length < 2) await sleep(1);
    // Первый кончился, второй идёт: таймер взведёт он.
    expect(live.size).toBe(0);
    gates[1]?.resolve();
    await Promise.all([one, same, two]);
    expect(live.size).toBe(1);
    await t.scheduler.stop();
    expect(live.size).toBe(0);
  });

  test('одно задание с одной незаписанной — тоже исключение', async () => {
    const t = setup({ a: daily3 }, () => ok({ processed: 1, failed: 1 }));
    t.scheduler.start();
    t.shift(DAY);
    await expect(t.scheduler.runDueJobs()).rejects.toThrow(
      "'a': не записано 1",
    );
  });

  test('отказ не мешает остальным; в конце — одно исключение со всеми', async () => {
    const outcome: Record<string, () => RunResult> = {
      a: () => CoreErrors.SERVER_INTERNAL.err(),
      b: () => {
        throw new Error('сломано');
      },
      c: () => ok({ processed: 1, failed: 3 }),
      d: () => DONE,
    };
    const t = setup({ a: daily3, b: daily3, c: daily3, d: daily3 }, (name) =>
      (outcome[name] as () => RunResult)(),
    );
    t.scheduler.start();
    t.shift(DAY);
    const error = await t.scheduler.runDueJobs().then(
      () => undefined,
      (e: Error) => e.message,
    );
    expect(t.ran).toEqual(['a', 'b', 'c', 'd']);
    expect(error).toContain("'a': SERVER_INTERNAL");
    expect(error).toContain("'b': Error: сломано");
    expect(error).toContain("'c': не записано 3");
    expect(error).not.toContain("'d'");
    // Прошлый отказ второй раз не всплывает.
    await t.scheduler.runDueJobs();
    expect(t.ran).toHaveLength(4);
  });

  test('stop: идущий дорабатывает, остальные не начинаются, вызов разрешается', async () => {
    const t = setup({ a: daily3, b: daily3 }, async () => {
      await sleep(20);
      return DONE;
    });
    t.scheduler.start();
    t.shift(DAY);
    const running = t.scheduler.runDueJobs();
    while (t.ran.length === 0) await sleep(1);
    await t.scheduler.stop();
    await running;
    expect(t.ran).toEqual(['a']);
    expect(await t.store.getLastRunAt('a')).toBe(t.now());
    expect(await t.store.getLastRunAt('b')).toBeUndefined();
  });

  test('новый старт после stop посреди пачки догоняет остальные по истории', async () => {
    const store = new MemoryJobRunRepo();
    // Оба уже шли сегодня: без истории старт ждал бы следующего окна.
    await store.setLastRunAt('a', NOON);
    await store.setLastRunAt('b', NOON);
    const t = setup(
      { a: daily3, b: daily3 },
      async () => {
        await sleep(20);
        return DONE;
      },
      store,
    );
    t.scheduler.start();
    t.shift(DAY);
    const running = t.scheduler.runDueJobs();
    while (t.ran.length === 0) await sleep(1);
    await t.scheduler.stop();
    await running;
    expect(t.ran).toEqual(['a']);

    t.scheduler.start();
    // Догон при старте — через стартовую задержку по часам приложения.
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual(['a']);
    t.shift(3 * MIN);
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual(['a', 'b']);
    expect(await store.getLastRunAt('b')).toBe(t.now());
  });

  test('не запущен — исключение с подсказкой', async () => {
    const t = setup({ early: daily3 });
    await expect(t.scheduler.runDueJobs()).rejects.toThrow('start()');
    t.scheduler.start();
    await t.scheduler.stop();
    await expect(t.scheduler.runDueJobs()).rejects.toThrow('start()');
    expect(t.ran).toEqual([]);
  });
});
