import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';
import type { JobSchedule } from '#core/domain/contracts/job-def';
import { MemoryLogger } from '#core/testing/index';
import { Lock } from '../uow/lock';
import { MemoryJobRunRepo } from './job-run-repo';
import { JobSchedulePlanner } from './job-schedule-planner';
import {
  FakeJobApi,
  jobDefOf,
  moduleOf,
  sleep,
  waitFor,
} from './job-scheduler.fixture';
import { ScheduledJobRunner } from './scheduled-job-runner';

/** Ждёт асинхронного предиката (поллинг с дедлайном). */
async function waitForAsync(
  predicate: () => Promise<boolean>,
  timeoutMs = 2000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await sleep(5);
  }
  throw new Error(`waitForAsync: условие не выполнено за ${timeoutMs}мс`);
}

/** История с задержкой и сбоями: медленное чтение и запись, отказ по флагу. */
class SlowJobRunRepo extends MemoryJobRunRepo {
  writes = 0;
  constructor(
    private readonly options: {
      readonly readMs?: number;
      readonly writeMs?: number;
      readonly failRead?: boolean;
      readonly failWrite?: boolean;
    },
  ) {
    super();
  }

  override async getLastRunAt(jobName: string) {
    if (this.options.readMs) await sleep(this.options.readMs);
    if (this.options.failRead) throw new Error('история не читается');
    return super.getLastRunAt(jobName);
  }

  override async setLastRunAt(jobName: string, at: number) {
    if (this.options.writeMs) await sleep(this.options.writeMs);
    if (this.options.failWrite) throw new Error('история не пишется');
    this.writes++;
    return super.setLastRunAt(jobName, at);
  }
}

const START_DELAY_MS = 10;
const JOB_NAME = 'test-job';

function makeRunner(
  schedule: JobSchedule,
  options: ConstructorParameters<typeof FakeJobApi>[0] = {},
  store = new MemoryJobRunRepo(),
) {
  const job = jobDefOf(JOB_NAME, schedule);
  const module = moduleOf('test-module', [job]);
  const api = new FakeJobApi(options);
  const logger = new MemoryLogger();
  const runner = new ScheduledJobRunner({
    module,
    job,
    api,
    planner: new JobSchedulePlanner(),
    store,
    clock: () => Date.now(),
    logger,
    startDelayMs: START_DELAY_MS,
    queue: new Lock(),
  });
  return { runner, api, store, logger, module, job };
}

// Активные раннеры — гасим после каждого теста
const active: ScheduledJobRunner[] = [];

afterEach(async () => {
  await Promise.all(active.splice(0).map((runner) => runner.stop()));
  setSystemTime();
});

describe('ScheduledJobRunner — interval', () => {
  test('первый прогон — после интервала от старта, затем по интервалу', async () => {
    const { runner, api } = makeRunner({ kind: 'interval', intervalMs: 30 });
    active.push(runner);

    runner.start();

    await sleep(15);
    expect(api.starts()).toBe(0); // ещё рано

    await waitFor(() => api.starts() >= 1);
    await waitFor(() => api.starts() >= 2);
    expect(api.starts()).toBeGreaterThanOrEqual(2);
  });

  test('runAtStart без lastRunAt: первый прогон через стартовую задержку', async () => {
    const { runner, api } = makeRunner({
      kind: 'interval',
      intervalMs: 60_000,
      runAtStart: true,
    });
    active.push(runner);

    runner.start();

    await waitFor(() => api.starts() >= 1, 500);
    expect(api.starts()).toBe(1);
  });

  test('runAtStart со свежим lastRunAt: быстрого прогона нет — ждём остаток интервала', async () => {
    const intervalMs = 60;
    const store = new MemoryJobRunRepo();
    // последний прогон — половину интервала назад
    await store.setLastRunAt(JOB_NAME, Date.now() - intervalMs / 2);
    const { runner, api } = makeRunner(
      { kind: 'interval', intervalMs, runAtStart: true },
      {},
      store,
    );
    active.push(runner);

    runner.start();

    // Стартовая задержка прошла, но интервал с lastRun ещё не истёк:
    // прогон ждёт остаток интервала, а не стартовую задержку
    await sleep(START_DELAY_MS + 10);
    expect(api.starts()).toBe(0);

    await waitFor(() => api.starts() >= 1);
    expect(api.starts()).toBeGreaterThanOrEqual(1);
  });

  test('прогон идёт через api.runJob со своим модулем и заданием, lastRunAt записывается', async () => {
    const before = Date.now();
    const { runner, api, store, module, job } = makeRunner({
      kind: 'interval',
      intervalMs: 20,
    });
    active.push(runner);

    runner.start();
    await waitFor(() => api.starts() >= 1);

    expect(api.calls[0]?.module).toBe(module);
    expect(api.calls[0]?.job).toBe(job);
    await waitForAsync(
      async () => (await store.getLastRunAt(JOB_NAME)) !== undefined,
    );
    expect(await store.getLastRunAt(JOB_NAME)).toBeGreaterThanOrEqual(before);
  });

  test('stop(): прогоны прекращаются', async () => {
    const { runner, api } = makeRunner({ kind: 'interval', intervalMs: 20 });

    runner.start();
    await waitFor(() => api.starts() >= 1);
    await runner.stop();

    const startsAtStop = api.starts();
    await sleep(60);
    expect(api.starts()).toBe(startsAtStop);
  });

  test('сбой прогона — и Err, и исключение: warn, lastRunAt записан, следующий прогон происходит', async () => {
    // первый прогон — Err(DomainError), второй — исключение runJob
    const { runner, api, store, logger } = makeRunner(
      { kind: 'interval', intervalMs: 20 },
      { outcome: (call) => (call === 1 ? 'err' : 'throw') },
    );
    active.push(runner);

    runner.start();
    await waitFor(() => api.starts() >= 3);
    expect(api.starts()).toBeGreaterThanOrEqual(3);

    const warns = logger.records.filter(
      (r) => r.level === 'warn' && r.source === 'job-runner',
    );
    expect(warns.length).toBeGreaterThanOrEqual(2);
    expect(warns.every((r) => r.message.includes(JOB_NAME))).toBe(true);
    // Один warn — Err из runJob (код ошибки), другой — текст исключения
    expect(
      warns.some(
        (r) =>
          r.message === `Ошибка прогона job '${JOB_NAME}': SERVER_INTERNAL`,
      ),
    ).toBe(true);
    expect(
      warns.some(
        (r) =>
          r.message ===
          `Ошибка прогона job '${JOB_NAME}': Error: модуль не подключён`,
      ),
    ).toBe(true);
    expect(await store.getLastRunAt(JOB_NAME)).toBeDefined();
  });

  test('долгий прогон: параллельный запуск не начинается', async () => {
    const { runner, api } = makeRunner(
      { kind: 'interval', intervalMs: 5 },
      { durationMs: 60 },
    );
    active.push(runner);

    runner.start();
    await sleep(40); // несколько тиков интервала внутри одного прогона

    expect(api.starts()).toBe(1);
  });
});

describe('ScheduledJobRunner — календарные расписания', () => {
  const daily: JobSchedule = { kind: 'dailyAt', hour: 12, minute: 0 };

  test('misfire: упущенный ежедневный запуск выполняется после стартовой задержки', async () => {
    // Сейчас 2026-01-10 13:00Z; lastRun — вчера 12:00 → сегодняшний 12:00 упущен
    setSystemTime(new Date('2026-01-10T13:00:00.000Z'));
    const store = new MemoryJobRunRepo();
    await store.setLastRunAt(JOB_NAME, Date.UTC(2026, 0, 9, 12, 0));
    const { runner, api } = makeRunner(daily, {}, store);
    active.push(runner);

    runner.start();

    await waitFor(() => api.starts() >= 1, 500);
    expect(api.starts()).toBe(1);
  });

  test('misfire multi: упущено несколько суток — ровно один догоняющий прогон', async () => {
    setSystemTime(new Date('2026-01-10T13:00:00.000Z'));
    const store = new MemoryJobRunRepo();
    await store.setLastRunAt(JOB_NAME, Date.UTC(2026, 0, 5, 12, 0)); // 5 дней назад
    const { runner, api } = makeRunner(daily, {}, store);
    active.push(runner);

    runner.start();

    await waitFor(() => api.starts() >= 1, 500);
    await sleep(START_DELAY_MS * 4);
    expect(api.starts()).toBe(1); // не 5 — один догоняющий
  });

  test('без misfire: время впереди — прогона нет до расписания', async () => {
    setSystemTime(new Date('2026-01-10T10:00:00.000Z'));
    const { runner, api } = makeRunner(daily);
    active.push(runner);

    runner.start();

    await sleep(START_DELAY_MS * 3);
    expect(api.starts()).toBe(0);
  });

  test('без lastRunAt и с прошедшим временем сегодня: это не misfire — ждём завтра', async () => {
    // lastRun нет → nextRunAfter(now) всегда в будущем → прогон только завтра
    setSystemTime(new Date('2026-01-10T13:00:00.000Z'));
    const { runner, api } = makeRunner(daily);
    active.push(runner);

    runner.start();

    await sleep(START_DELAY_MS * 3);
    expect(api.starts()).toBe(0);
  });
});

describe('ScheduledJobRunner — остановка', () => {
  test('stop() ждёт идущий прогон и запись истории; после — прогонов нет', async () => {
    const { runner, api, store } = makeRunner(
      { kind: 'interval', intervalMs: 10 },
      { durationMs: 60 },
    );
    active.push(runner);

    runner.start();
    await waitFor(() => api.starts() >= 1);
    await runner.stop();

    expect(await store.getLastRunAt(JOB_NAME)).toBeDefined();
    const startsAtStop = api.starts();
    await sleep(40);
    expect(api.starts()).toBe(startsAtStop);
  });

  test('stop() ждёт медленную запись истории', async () => {
    const store = new SlowJobRunRepo({ writeMs: 40 });
    const { runner, api } = makeRunner(
      { kind: 'interval', intervalMs: 10 },
      {},
      store,
    );
    active.push(runner);

    runner.start();
    await waitFor(() => api.starts() >= 1);
    await runner.stop();

    expect(store.writes).toBe(1);
  });

  test('stop() без прогона и повторно — разрешается; start() после — прогоны идут', async () => {
    const { runner, api } = makeRunner({ kind: 'interval', intervalMs: 10 });
    active.push(runner);

    await runner.stop();
    runner.start();
    await runner.stop();
    await runner.stop();
    runner.start();

    await waitFor(() => api.starts() >= 1);
  });

  test('stop() во время чтения истории — взвода нет', async () => {
    const store = new SlowJobRunRepo({ readMs: 30 });
    const { runner, api } = makeRunner(
      { kind: 'interval', intervalMs: 5 },
      {},
      store,
    );
    active.push(runner);

    runner.start();
    await runner.stop();

    await sleep(40);
    expect(api.starts()).toBe(0);
  });

  test('история не читается — warn, прогон по плану без истории', async () => {
    const store = new SlowJobRunRepo({ failRead: true });
    const { runner, api, logger } = makeRunner(
      { kind: 'interval', intervalMs: 10 },
      {},
      store,
    );
    active.push(runner);

    runner.start();
    await waitFor(() => api.starts() >= 1);

    const warn = logger.records.find(
      (r) => r.level === 'warn' && r.source === 'job-runner',
    );
    expect(warn?.message).toBe(
      `История прогонов не читается job '${JOB_NAME}': Error: история не читается`,
    );
  });

  test('история не пишется — warn, следующий прогон есть, stop() не отказывает', async () => {
    const store = new SlowJobRunRepo({ failWrite: true });
    const { runner, api, logger } = makeRunner(
      { kind: 'interval', intervalMs: 10 },
      {},
      store,
    );
    active.push(runner);

    runner.start();
    await waitFor(() => api.starts() >= 2);
    await runner.stop();

    expect(
      logger.records.some(
        (r) =>
          r.level === 'warn' &&
          r.source === 'job-runner' &&
          r.message ===
            `История прогонов не пишется job '${JOB_NAME}': Error: история не пишется`,
      ),
    ).toBe(true);
  });
});

describe('ScheduledJobRunner — сбой лога', () => {
  test('warn бросает — история пишется, следующий прогон есть', async () => {
    const job = jobDefOf(JOB_NAME, { kind: 'interval', intervalMs: 10 });
    const api = new FakeJobApi({ outcome: () => 'err' });
    const store = new SlowJobRunRepo({});
    const logger = new MemoryLogger();
    logger.warn = () => {
      throw new Error('лог недоступен');
    };
    const runner = new ScheduledJobRunner({
      module: moduleOf('test-module', [job]),
      job,
      api,
      planner: new JobSchedulePlanner(),
      store,
      clock: () => Date.now(),
      logger,
      startDelayMs: START_DELAY_MS,
      queue: new Lock(),
    });
    active.push(runner);

    runner.start();
    await waitFor(() => api.starts() >= 2);

    expect(store.writes).toBeGreaterThanOrEqual(1);
  });
});

describe('ScheduledJobRunner — задержка длиннее таймера', () => {
  test('ежемесячное задание: таймер не длиннее 2^31−1 мс, по нему — перевзвод, а не прогон', async () => {
    // Сейчас 1 января; следующий запуск — 1 февраля: ≈ 31 сутки > 24,8 суток
    setSystemTime(new Date('2026-01-01T13:00:00.000Z'));
    const long: { fn: () => void; ms: number }[] = [];
    const real = globalThis.setTimeout;
    globalThis.setTimeout = ((fn: () => void, ms = 0) => {
      if (ms < 60_000) return real(fn, ms);
      long.push({ fn, ms });
      return real(() => {}, 0);
    }) as typeof setTimeout;
    try {
      const { runner, api } = makeRunner({
        kind: 'monthlyAt',
        day: 1,
        hour: 12,
        minute: 0,
      });
      active.push(runner);

      runner.start();
      await waitFor(() => long.length >= 1);
      expect(long[0]?.ms).toBe(2 ** 31 - 1);

      long[0]?.fn();
      expect(long.length).toBe(2);
      expect((long[0]?.ms ?? 0) + (long[1]?.ms ?? 0)).toBe(
        Date.UTC(2026, 1, 1, 12, 0) - Date.UTC(2026, 0, 1, 13, 0),
      );
      await sleep(20);
      expect(api.starts()).toBe(0);
    } finally {
      globalThis.setTimeout = real;
    }
  });
});

describe('ScheduledJobRunner — сбой планирования', () => {
  test('расписание бросает после прогона — warn, stop() разрешается, start() снова планирует', async () => {
    const job = jobDefOf(JOB_NAME, { kind: 'interval', intervalMs: 10 });
    const api = new FakeJobApi({});
    const logger = new MemoryLogger();
    const real = new JobSchedulePlanner();
    let calls = 0;
    const planner = {
      nextRunAfter: (schedule: JobSchedule, after: number) => {
        calls++;
        if (calls === 2) throw new Error('расписание сломано');
        return real.nextRunAfter(schedule, after);
      },
    } as JobSchedulePlanner;
    const runner = new ScheduledJobRunner({
      module: moduleOf('test-module', [job]),
      job,
      api,
      planner,
      store: new MemoryJobRunRepo(),
      clock: () => Date.now(),
      logger,
      startDelayMs: START_DELAY_MS,
      queue: new Lock(),
    });
    active.push(runner);

    runner.start();
    await waitFor(() => logger.records.length >= 1);
    expect(logger.records).toEqual([
      {
        level: 'warn',
        source: 'job-runner',
        message: `Сбой планирования job '${JOB_NAME}': Error: расписание сломано`,
      },
    ]);
    await runner.stop();
    runner.start();
    await waitFor(() => api.starts() >= 2);
  });
});
