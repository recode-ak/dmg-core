import { afterEach, describe, expect, test } from 'bun:test';
import type { JobSchedule } from '#core/domain/contracts/job-def';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { ok } from '#core/kernel/result/result';
import { MemoryLogger } from '#core/testing/memory-logger';
import { InProcJobScheduler } from './in-proc-job-scheduler';
import { type JobRunRepo, MemoryJobRunRepo } from './job-run-repo';
import type { JobRunApi } from './job-scheduler';
import { jobDefOf, moduleOf, sleep } from './job-scheduler.fixture';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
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
});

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

  test('не наступившее ждёт срока по новым часам, а не прежней задержки', async () => {
    const t = setup({ early: daily3 });
    t.scheduler.start();
    t.shift(15 * HOUR - 30);
    await t.scheduler.runDueJobs();
    expect(t.ran).toEqual([]);
    // Часы теста стоят, таймер — по часам машины.
    await sleep(80);
    expect(t.ran).toContain('early');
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
