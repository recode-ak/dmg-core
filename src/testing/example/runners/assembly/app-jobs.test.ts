import { describe, expect, it } from 'bun:test';
import { InProcJobScheduler } from '#core/app/job/in-proc-job-scheduler';
import { JsonFile } from '#core/app/storage/json-file';
import { TodoModuleDef } from '#core/testing/example/platform/domain/todo/contract';
import { TaskArDef } from '#core/testing/example/platform/domain/todo/testing';
import { TestWorld, testUuid, useTempDir } from '#core/testing/index';
import { App } from './app';

// Задания после сдвига часов на мире тестов: планировщик — тот же, что в
// раннере, живёт от `start` до `stop` мира; тест двигает часы и ждёт
// `runDueJobs()`, затем `settled()` — реакции на события заданий.

const dir = useTempDir('example-jobs-');
const DONE_TASK = testUuid('task:done');
const file = () => new JsonFile(dir().file('tasks.json'));

/** Сборка с планировщиком — как в раннере продукта. */
async function world() {
  const w = await TestWorld.create({
    app: (ports) => {
      const app = new App(
        { mode: 'test', dataDir: dir().path, users: [testUuid('olga')] },
        ports,
      );
      const { clock, logger } = ports;
      const modules = [TodoModuleDef];
      const jobs = new InProcJobScheduler({
        api: app.api,
        modules,
        clock,
        logger,
      });
      return { app, jobs };
    },
    at: Date.UTC(2026, 9, 1, 12),
    persons: { olga: {} },
    seed: async (w) => {
      await file().write(
        w.rows(TaskArDef, [
          {
            uuid: DONE_TASK,
            ownerId: w.person('olga').uuid,
            title: 'Хлеб',
            status: 'done',
            createdAt: w.time('T-3d'),
            updatedAt: w.time('T-2d'),
            completedAt: w.time('T-2d'),
            version: 1,
          },
        ]),
      );
    },
    start: ({ app, jobs }) => {
      const unsubscribe = app.start();
      jobs.start();
      return async () => {
        await jobs.stop();
        await unsubscribe();
      };
    },
  });
  const status = async () =>
    ((await file().read()) as { status: string }[])[0]?.status;
  return { w, status };
}

describe('учебное приложение: задания после сдвига часов', () => {
  it('сделанная задача уходит в архив, когда наступил срок, а не раньше', async () => {
    const { w, status } = await world();
    try {
      w.setNow(w.time('T+10h'));
      await w.app.jobs.runDueJobs();
      expect(await status()).toBe('done');
      w.setNow(w.time('T+1d'));
      await w.app.jobs.runDueJobs();
      await w.settled();
      expect(await status()).toBe('archived');
    } finally {
      await w.stop();
    }
  });
});
