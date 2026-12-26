import { describe, expect, test } from 'bun:test';
import type { AnyJobDef } from '#core/domain/contracts/job-def';
import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import { Trace } from '#core/kernel/trace/trace';
import {
  expectErr,
  expectOk,
  TEST_NOW,
  testAppContext,
} from '#core/testing/index';
import type { ModuleDeps } from '../context';
import { ModuleFacades } from '../facade/module-facades';
import { InProcJobScheduler } from './in-proc-job-scheduler';
import { JobFromDef, type JobReport } from './job-from-def';
import { MemoryJobRunRepo } from './job-run-repo';
import { jobDefOf, moduleOf, sleep, waitFor } from './job-scheduler.fixture';

const every20ms = { kind: 'interval', intervalMs: 20 } as const;

/** Задание, чьи прогоны держатся, пока тест не отпустит. */
class Gated extends JobFromDef<AnyJobDef, ModuleDeps> {
  /** Следы начатых прогонов по порядку. */
  readonly started: Trace[] = [];
  private readonly gates: ((fail: boolean) => void)[] = [];
  active = 0;
  peak = 0;
  ended = 0;

  protected async run(job: { trace: Trace }): Promise<JobReport> {
    this.started.push(job.trace);
    this.active += 1;
    this.peak = Math.max(this.peak, this.active);
    const fail = await new Promise<boolean>((resolve) => {
      this.gates.push(resolve);
    });
    this.active -= 1;
    this.ended += 1;
    if (fail) throw new Error('сбой прогона');
    return { processed: 1, failed: 0 };
  }

  /** Отпускает старший из идущих прогонов. */
  async release(fail = false): Promise<void> {
    await waitFor(() => this.gates.length > 0);
    this.gates.shift()?.(fail);
  }
}

function job(name = 'gated', app = testAppContext().app) {
  const def = jobDefOf(name, every20ms);
  const module: AnyModuleDef = moduleOf(`m-${name}`, [def]);
  const impl = new Gated(def, { app, facades: new ModuleFacades() }, module);
  return { def, module, impl };
}

const trace = (def: AnyJobDef) => Trace.forJob(def);

describe('JobFromDef: одно задание за раз', () => {
  test('второй вызов ждёт идущий и идёт сам', async () => {
    const { def, impl } = job();
    const first = trace(def);
    const second = trace(def);

    const a = impl.handle(first);
    const b = impl.handle(second);
    await sleep(10);
    expect(impl.started).toEqual([first]);

    await impl.release();
    await impl.release();
    expectOk(await a);
    expectOk(await b);

    expect(impl.started).toEqual([first, second]);
    expect(impl.peak).toBe(1);
  });

  test('время записи ждавшего прогона — его начало, а не вызов', async () => {
    const ctx = testAppContext();
    const { def, impl } = job('late', ctx.app);

    const a = impl.handle(trace(def));
    const b = impl.handle(trace(def));
    await waitFor(() => impl.active === 1);
    ctx.setNow(TEST_NOW + 60_000);
    await impl.release();
    await impl.release();
    await Promise.all([a, b]);

    expect(ctx.oplog.records.map((r) => r.at)).toEqual([
      TEST_NOW,
      TEST_NOW + 60_000,
    ]);
  });

  test('отказ первого второго не отменяет', async () => {
    const { def, impl } = job();

    const a = impl.handle(trace(def));
    const b = impl.handle(trace(def));
    await impl.release(true);
    await impl.release();

    expectErr(await a, 'SERVER_INTERNAL');
    expectOk(await b);
    expect(impl.ended).toBe(2);
    expect(impl.peak).toBe(1);
  });

  test('бросок первого мимо перехвата второго не отменяет', async () => {
    const ctx = testAppContext();
    let broken = true;
    const clock = () => {
      if (!broken) return ctx.app.clock();
      broken = false;
      throw new Error('часы');
    };
    const { def, impl } = job('clock', { ...ctx.app, clock });

    const a = impl.handle(trace(def));
    const b = impl.handle(trace(def));
    await expect(a).rejects.toThrow('часы');
    await impl.release();

    expectOk(await b);
  });

  test('разные задания друг друга не ждут', async () => {
    const one = job('one');
    const two = job('two');

    const a = one.impl.handle(trace(one.def));
    const b = two.impl.handle(trace(two.def));
    await waitFor(() => one.impl.active === 1 && two.impl.active === 1);

    await one.impl.release();
    await two.impl.release();
    await Promise.all([a, b]);
  });

  test('scheduler.stop() ждёт прогон расписания за таким же прямым; стоящий в очереди не начат', async () => {
    const held = job('held');
    const queued = job('queued');
    const jobs = [held, queued];
    const called: string[] = [];
    const store = new MemoryJobRunRepo();
    const scheduler = new InProcJobScheduler({
      api: {
        runJob: (_module, def, t) => {
          called.push(def.name);
          const target = jobs.find((j) => j.def === def);
          if (target === undefined) throw new Error(def.name);
          return target.impl.handle(t);
        },
      },
      modules: [held.module, queued.module],
      clock: () => Date.now(),
      logger: testAppContext().app.logger,
      store,
      startDelayMs: 1,
    });
    // Прямой прогон идёт, расписание встаёт за ним; второе задание — в очереди.
    const direct = held.impl.handle(trace(held.def));
    scheduler.start();
    await waitFor(() => called.length === 1);
    await sleep(40);
    expect(held.impl.started).toHaveLength(1);

    let stopped = false;
    const stopping = scheduler.stop().then(() => {
      stopped = true;
    });
    await held.impl.release();
    await direct;
    await sleep(10);
    expect(stopped).toBe(false);

    await held.impl.release();
    await stopping;

    expect(held.impl.ended).toBe(2);
    expect(await store.getLastRunAt('held')).toBeDefined();
    expect(called).toEqual(['held']);
    expect(await store.getLastRunAt('queued')).toBeUndefined();
  });
});
