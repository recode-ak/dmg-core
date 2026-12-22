import { afterEach, describe, expect, test } from 'bun:test';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { ok } from '#core/kernel/result/result';
import { MemoryLogger } from '#core/testing/index';
import { Lock } from '../uow/lock';
import { InProcJobScheduler } from './in-proc-job-scheduler';
import { MemoryJobRunRepo } from './job-run-repo';
import type { JobRunApi } from './job-scheduler';
import {
  FakeJobApi,
  jobDefOf,
  moduleOf,
  sleep,
  waitFor,
} from './job-scheduler.fixture';

const every20ms = { kind: 'interval', intervalMs: 20 } as const;

function makeScheduler(
  modules: Parameters<typeof moduleOf>[1][] = [],
  names: string[] = [],
  options: ConstructorParameters<typeof FakeJobApi>[0] = {},
) {
  const api = new FakeJobApi(options);
  const store = new MemoryJobRunRepo();
  const logger = new MemoryLogger();
  const defs = modules.map((jobs, i) => moduleOf(names[i] ?? `m${i}`, jobs));
  const scheduler = new InProcJobScheduler({
    api,
    modules: defs,
    clock: () => Date.now(),
    logger,
    store,
    startDelayMs: 5,
  });
  activeSchedulers.push(scheduler);
  return { scheduler, api, logger, store };
}

const activeSchedulers: InProcJobScheduler[] = [];

afterEach(async () => {
  await Promise.allSettled(activeSchedulers.splice(0).map((s) => s.stop()));
});

describe('InProcJobScheduler', () => {
  test('start запускает задания всех модулей; stop останавливает', async () => {
    const { scheduler, api, logger } = makeScheduler([
      [jobDefOf('job-a', every20ms)],
      [jobDefOf('job-b', every20ms)],
    ]);

    scheduler.start();
    await waitFor(() => api.starts('job-a') >= 1 && api.starts('job-b') >= 1);

    await scheduler.stop();
    const aRuns = api.starts('job-a');
    const bRuns = api.starts('job-b');
    await sleep(60);
    expect(api.starts('job-a')).toBe(aRuns);
    expect(api.starts('job-b')).toBe(bRuns);

    // Регистрация залогирована
    expect(
      logger.records.some(
        (r) =>
          r.level === 'info' &&
          r.source === 'job-scheduler' &&
          r.message.includes('job-a'),
      ),
    ).toBe(true);
  });

  test('повторный start без stop — ошибка', () => {
    const { scheduler } = makeScheduler();

    scheduler.start();
    expect(() => scheduler.start()).toThrow('уже запущен');
  });

  test('после stop можно запустить снова', async () => {
    const { scheduler } = makeScheduler([[jobDefOf('job-a', every20ms)]]);

    scheduler.start();
    await scheduler.stop();
    expect(() => scheduler.start()).not.toThrow();
  });

  test('stop ждёт идущие прогоны всех заданий с записью истории', async () => {
    const { scheduler, api, store } = makeScheduler(
      [[jobDefOf('job-a', every20ms)], [jobDefOf('job-b', every20ms)]],
      [],
      { durationMs: 40 },
    );

    scheduler.start();
    await waitFor(() => api.starts('job-a') >= 1 && api.starts('job-b') >= 1);
    await scheduler.stop();

    expect(await store.getLastRunAt('job-a')).toBeDefined();
    expect(await store.getLastRunAt('job-b')).toBeDefined();
  });

  test('start до разрешения stop — ошибка с подсказкой; после — запуск', async () => {
    const { scheduler } = makeScheduler([[jobDefOf('job-a', every20ms)]]);

    scheduler.start();
    const stopping = scheduler.stop();
    expect(() => scheduler.start()).toThrow('await stop()');
    await stopping;
    expect(() => scheduler.start()).not.toThrow();
  });

  test('два задания с одним именем в разных модулях — ошибка конфигурации в start', () => {
    const { scheduler } = makeScheduler([
      [jobDefOf('same-name', every20ms)],
      [jobDefOf('same-name', every20ms)],
    ]);

    expect(() => scheduler.start()).toThrow('same-name');
  });

  test('повтор stop до разрешения — то же обещание; start всё ещё ждёт', async () => {
    const { scheduler } = makeScheduler([[jobDefOf('job-a', every20ms)]]);

    scheduler.start();
    const first = scheduler.stop();
    const second = scheduler.stop();
    expect(second).toBe(first);
    expect(() => scheduler.start()).toThrow('await stop()');
    await first;
    expect(() => scheduler.start()).not.toThrow();
  });
});

type RunResult = Awaited<ReturnType<JobRunApi['runJob']>>;

const RUN_OK: RunResult = ok({ processed: 1, failed: 0 });

/** Прогон, конец которого решает тест. */
class Gate {
  readonly promise: Promise<RunResult>;
  end!: (result?: RunResult) => void;
  fail!: (error: Error) => void;

  constructor() {
    this.promise = new Promise((resolve, reject) => {
      this.end = (result = RUN_OK) => resolve(result);
      this.fail = reject;
    });
  }
}

/** `runJob` с управляемым концом: прогон идёт, пока тест его не закончит. */
class GatedApi implements JobRunApi {
  readonly started: string[] = [];
  private readonly gates = new Map<string, Gate>();
  private readonly running = new Set<string>();
  /** Наибольшее число прогонов, шедших одновременно. */
  peak = 0;
  private open = false;

  /** `instant` — задания, чей прогон кончается сразу. */
  constructor(private readonly instant: readonly string[] = []) {}

  readonly runJob: JobRunApi['runJob'] = async (_module, job) => {
    this.started.push(job.name);
    this.running.add(job.name);
    this.peak = Math.max(this.peak, this.running.size);
    const gate = new Gate();
    this.gates.set(job.name, gate);
    if (this.open || this.instant.includes(job.name)) gate.end();
    try {
      return await gate.promise;
    } finally {
      this.running.delete(job.name);
    }
  };

  starts(name: string): number {
    return this.started.filter((n) => n === name).length;
  }

  gate(name: string): Gate {
    const gate = this.gates.get(name);
    if (gate === undefined) throw new Error(`прогон ${name} не начинался`);
    return gate;
  }

  /** Закончить идущие и впредь не держать: уборка теста. */
  releaseAll(): void {
    this.open = true;
    for (const gate of this.gates.values()) gate.end();
  }
}

const hourly = { kind: 'interval', intervalMs: 3_600_000 } as const;

/** Даёт сработать всем таймерам со стартовой задержкой. */
const settle = () => sleep(30);

const cleanups: (() => Promise<void>)[] = [];

/**
 * Планировщик на догоне: у всех заданий отметка двухчасовой давности.
 * `modules` — модули со списками имён заданий.
 */
async function overdue(
  modules: string[][],
  options: {
    readonly api?: JobRunApi;
    readonly gated?: GatedApi;
    readonly store?: MemoryJobRunRepo;
    readonly schedules?: Record<
      string,
      { kind: 'interval'; intervalMs: number }
    >;
  } = {},
) {
  const gated = options.gated ?? new GatedApi();
  const store = options.store ?? new MemoryJobRunRepo();
  const logger = new MemoryLogger();
  const past = Date.now() - 7_200_000;
  for (const name of modules.flat()) {
    await MemoryJobRunRepo.prototype.setLastRunAt.call(store, name, past);
  }
  const scheduler = new InProcJobScheduler({
    api: options.api ?? gated,
    modules: modules.map((names) =>
      moduleOf(
        `m-${names.join('-')}`,
        names.map((n) => jobDefOf(n, options.schedules?.[n] ?? hourly)),
      ),
    ),
    clock: () => Date.now(),
    logger,
    store,
    startDelayMs: 5,
  });
  cleanups.push(async () => {
    gated.releaseAll();
    await scheduler.stop();
  });
  const warns = () => logger.records.filter((r) => r.level === 'warn');
  return { scheduler, api: gated, store, logger, past, warns };
}

/** Перехват таймеров предупреждения о долгом прогоне (10 мин). */
function captureLongRunTimers() {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const armed: { fire: () => void; handle: unknown }[] = [];
  const cleared = new Set<unknown>();
  globalThis.setTimeout = ((fn: () => void, ms = 0) => {
    if (ms !== 10 * 60_000) return realSet(fn, ms);
    const handle = realSet(() => {}, 0);
    armed.push({ fire: fn, handle });
    return handle;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((handle: Parameters<typeof clearTimeout>[0]) => {
    cleared.add(handle);
    realClear(handle);
  }) as typeof clearTimeout;
  cleanups.push(async () => {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
  });
  return { armed, cleared };
}

describe('InProcJobScheduler — прогоны по одному', () => {
  afterEach(async () => {
    // С конца: перехват таймеров ставится после планировщика и снимается первым
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  test('догон: одновременно идёт не больше одного, старты — в порядке объявления', async () => {
    const { scheduler, api } = await overdue([['a', 'b'], ['c']]);

    scheduler.start();
    for (const name of ['a', 'b', 'c']) {
      await waitFor(() => api.starts(name) === 1);
      await settle();
      api.gate(name).end();
    }

    expect(api.started).toEqual(['a', 'b', 'c']);
    expect(api.peak).toBe(1);
  });

  test('два задания «прочитал — записал, если записи нет» — запись одна', async () => {
    const records: string[] = [];
    const reading: Gate[] = [];
    const api: JobRunApi = {
      runJob: async (_module, job) => {
        const exists = records.length > 0;
        const gate = new Gate();
        reading.push(gate);
        await gate.promise;
        if (!exists) records.push(job.name);
        return RUN_OK;
      },
    };
    const { scheduler } = await overdue([['a'], ['b']], { api });

    scheduler.start();
    await waitFor(() => reading.length >= 1);
    await settle();
    reading[0]?.end();
    await waitFor(() => reading.length === 2);
    reading[1]?.end();
    await scheduler.stop();

    expect(records).toEqual(['a']);
  });

  test('Err и исключение прогона очередь не рвут; отметка есть у обоих', async () => {
    const { scheduler, api, store, past } = await overdue([['a', 'b', 'c']]);

    scheduler.start();
    await waitFor(() => api.starts('a') === 1);
    api.gate('a').end(CoreErrors.SERVER_INTERNAL.err());
    await waitFor(() => api.starts('b') === 1);
    api.gate('b').fail(new Error('модуль не подключён'));
    await waitFor(() => api.starts('c') === 1);

    expect(await store.getLastRunAt('a')).toBeGreaterThan(past);
    expect(await store.getLastRunAt('b')).toBeGreaterThan(past);
  });

  test('отказ записи истории — warn, следующий идёт', async () => {
    class FailingRepo extends MemoryJobRunRepo {
      override async setLastRunAt(): Promise<void> {
        throw new Error('история не пишется');
      }
    }
    const { scheduler, api, warns } = await overdue([['a', 'b']], {
      store: new FailingRepo(),
    });

    scheduler.start();
    await waitFor(() => api.starts('a') === 1);
    api.gate('a').end();
    await waitFor(() => api.starts('b') === 1);

    expect(warns().some((r) => r.message.includes('история не пишется'))).toBe(
      true,
    );
  });

  test('второй начинается после записи истории первого', async () => {
    const write = new Gate();
    let writing = false;
    class HeldRepo extends MemoryJobRunRepo {
      override async setLastRunAt(name: string, at: number): Promise<void> {
        if (name === 'a') {
          writing = true;
          await write.promise;
        }
        await super.setLastRunAt(name, at);
      }
    }
    const { scheduler, api } = await overdue([['a', 'b']], {
      store: new HeldRepo(),
    });

    scheduler.start();
    await waitFor(() => api.starts('a') === 1);
    api.gate('a').end();
    await waitFor(() => writing);
    await settle();
    expect(api.starts('b')).toBe(0);

    write.end();
    await waitFor(() => api.starts('b') === 1);
  });

  async function stoppedWithQueued() {
    const world = await overdue([['a', 'b']]);
    world.scheduler.start();
    await waitFor(() => world.api.starts('a') === 1);
    await settle();
    const stopping = world.scheduler.stop();
    world.api.gate('a').end();
    await stopping;
    return world;
  }

  test('stop(): идущий дописан с историей, стоящий в очереди не начат', async () => {
    const { api, store, logger, past } = await stoppedWithQueued();

    expect(api.starts('b')).toBe(0);
    expect(await store.getLastRunAt('a')).toBeGreaterThan(past);
    expect(await store.getLastRunAt('b')).toBe(past);
    expect(logger.records).toContainEqual(
      expect.objectContaining({
        level: 'info',
        source: 'job-runner',
        message: "Прогон job 'b' не начат: остановка",
      }),
    );
  });

  test('start() после такой остановки догоняет не начатый ровно одним прогоном', async () => {
    const { scheduler, api } = await stoppedWithQueued();

    scheduler.start();
    await waitFor(() => api.starts('b') === 1);
    api.gate('b').end();
    await settle();

    expect(api.starts('b')).toBe(1);
    expect(api.starts('a')).toBe(1);
  });

  test('stop() не разрешается до конца идущего; start() до того — исключение', async () => {
    const { scheduler, api } = await overdue([['a']]);
    scheduler.start();
    await waitFor(() => api.starts('a') === 1);

    let stopped = false;
    const stopping = scheduler.stop().then(() => {
      stopped = true;
    });
    await settle();
    expect(stopped).toBe(false);
    expect(() => scheduler.start()).toThrow('await stop()');

    api.gate('a').end();
    await stopping;
    expect(stopped).toBe(true);
  });

  test('интервал короче чужого прогона: после него — один прогон, не пачка', async () => {
    const { scheduler, api } = await overdue([['a', 'b']], {
      gated: new GatedApi(['b']),
      schedules: { b: { kind: 'interval', intervalMs: 100 } },
    });

    scheduler.start();
    await waitFor(() => api.starts('a') === 1);
    // Несколько сроков `b` проходят, пока идёт `a`
    await sleep(450);
    expect(api.starts('b')).toBe(0);

    api.gate('a').end();
    await waitFor(() => api.starts('b') >= 1);
    // Окно короче интервала `b`: копившиеся места прошли бы здесь
    await sleep(40);
    expect(api.starts('b')).toBe(1);
  });

  test('два планировщика над одним api и store: зависшее первого не держит второй', async () => {
    const first = await overdue([['a']]);
    const second = await overdue([['b']], {
      gated: first.api,
      store: first.store,
    });

    first.scheduler.start();
    await waitFor(() => first.api.starts('a') === 1);
    second.scheduler.start();
    await waitFor(() => first.api.starts('b') === 1);
  });

  test('своя очередь продукта над runJob не блокирует: stop() с ждущим прогоном разрешается, после start() он идёт', async () => {
    const gated = new GatedApi();
    const queue = new Lock();
    const api: JobRunApi = {
      runJob: (...run) => queue.run(() => gated.runJob(...run)),
    };
    const { scheduler, store, past } = await overdue([['a', 'b']], {
      api,
      gated,
    });

    scheduler.start();
    await waitFor(() => gated.starts('a') === 1);
    await settle();
    const stopping = scheduler.stop();
    gated.gate('a').end();
    await stopping;
    expect(gated.starts('b')).toBe(0);

    scheduler.start();
    await waitFor(() => gated.starts('b') === 1);
    gated.gate('b').end();
    await scheduler.stop();
    expect(await store.getLastRunAt('b')).toBeGreaterThan(past);
  });

  test('прогон дольше 10 мин — один warn с именем, следующий всё ещё ждёт', async () => {
    const { scheduler, api, warns } = await overdue([['a', 'b']]);
    const timers = captureLongRunTimers();

    scheduler.start();
    await waitFor(() => api.starts('a') === 1);
    await settle();
    expect(timers.armed.length).toBe(1);

    timers.armed[0]?.fire();
    await settle();
    expect(warns()).toEqual([
      expect.objectContaining({
        source: 'job-runner',
        message: "Прогон job 'a' идёт дольше 10 мин: остальные задания ждут",
      }),
    ]);
    expect(api.starts('b')).toBe(0);

    api.gate('a').end();
    await waitFor(() => api.starts('b') === 1);
  });

  test('stop() не снимает предупреждение идущего прогона', async () => {
    const { scheduler, api, warns } = await overdue([['a']]);
    const timers = captureLongRunTimers();

    scheduler.start();
    await waitFor(() => api.starts('a') === 1);
    const stopping = scheduler.stop();
    expect(timers.armed.length).toBe(1);
    expect(timers.cleared.has(timers.armed[0]?.handle)).toBe(false);

    timers.armed[0]?.fire();
    expect(warns().length).toBe(1);

    api.gate('a').end();
    await stopping;
  });

  test('короткий прогон: таймер предупреждения снят, warn нет', async () => {
    const { scheduler, api, warns } = await overdue([['a']]);
    const timers = captureLongRunTimers();

    scheduler.start();
    await waitFor(() => api.starts('a') === 1);
    api.gate('a').end();
    await scheduler.stop();

    expect(timers.armed.length).toBe(1);
    expect(timers.cleared.has(timers.armed[0]?.handle)).toBe(true);
    expect(warns()).toEqual([]);
  });
});
