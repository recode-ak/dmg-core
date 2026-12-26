// Рецепт «где застряло» командами, как их вводит человек; `dmg-core` здесь —
// `bun src/cli/main.ts`. Обе стороны — на диске и по HTTP.
import { afterEach, describe, expect, it } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OperationRecord } from '#core/app/oplog/operation-record';
import { SystemCaller, UserCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import { expectOk } from '#core/testing/expect-result';
import { MemoryLogger } from '#core/testing/memory-logger';
import { useTempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import { TaskJsonRepo } from '../backend/todo/index';
import {
  AssignTaskUcDef,
  CreateTaskUcDef,
} from '../platform/domain/todo/contract';
import {
  RemoveUserUcDef,
  UsersModuleDef,
} from '../platform/domain/users/contract';
import type { AppUser } from '../platform/kernel/app-user';
import { FeedTodoModuleDef } from './feed-example.app';
import { FeedExampleApp } from './feed-example.assembly';
import { UsersServiceApp } from './feed-example.service';

const [ANNA, BORIS, VERA] = [testUuid(1), testUuid(2), testUuid(3)];
const CLI = join(import.meta.dir, '../../../cli/main.ts');

/** Вывод команды рецепта; код не 0 — исключение. */
async function run(...args: string[]): Promise<string> {
  const child = Bun.spawn([process.execPath, ...args], {
    stdin: 'ignore',
    stdout: 'pipe',
  });
  const [text, code] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`команда вышла с кодом ${code}`);
  return text.trim();
}

const SELECT = `import { Database } from "bun:sqlite"; console.log(new Database(process.argv[1], { readonly: true }).query("SELECT seq, name, app FROM events WHERE event_id = ?").get(process.argv[2]))`;

describe('учебный пример ленты: где застряло', () => {
  const dir = useTempDir('feed-example-stuck-');
  const stops: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) await stop();
  });

  const trace = () => Trace.fromRequest({ requestId: crypto.randomUUID() });
  const anna = new UserCaller<AppUser>({ uuid: ANNA, hasRole: () => false });

  /** Сервис и приложение; одно событие уже прошло, задача — на Борисе. */
  const world = async () => {
    const service = dir().file('users');
    const tasks = dir().file('tasks');
    const serviceLog = new MemoryLogger();
    const appLog = new MemoryLogger();
    const users = new UsersServiceApp(
      { mode: 'test', dataDir: service, users: [ANNA, BORIS, VERA] },
      { logger: serviceLog },
    );
    // Лента — своя у сервиса (`feed.db` в его данных): отказ — только записи.
    let refuse = false;
    const append = users.feed.append.bind(users.feed);
    users.feed.append = async (entries) => {
      if (refuse) throw new Error('диск');
      await append(entries);
    };
    let port = 0;
    /** Поднимает вход того же сервиса; ответ — остановка. */
    const serve = () => {
      const server = Bun.serve({
        hostname: '127.0.0.1',
        port,
        fetch: users.handle,
      });
      port = server.port ?? 0;
      const stop = () => server.stop(true);
      stops.push(stop);
      return stop;
    };
    const stopService = serve();
    /** Новый запуск приложения на тех же данных. */
    const launch = () => {
      const app = new FeedExampleApp(
        {
          mode: 'test',
          dataDir: tasks,
          users: { url: `http://127.0.0.1:${port}` },
        },
        { logger: appLog },
      );
      stops.push(() => app.stop());
      return app;
    };
    const app = launch();

    const remove = async (userId: string) =>
      expectOk(
        await users.api.dispatch(
          UsersModuleDef,
          RemoveUserUcDef.command({ userId }),
          new SystemCaller<AppUser>({
            kind: 'app',
            module: 'app',
            name: 'admin',
          }),
          trace(),
        ),
      );

    await app.feeds.catchUp();
    await remove(VERA);
    await app.feeds.catchUp();
    const { taskId } = expectOk(
      await app.api.dispatch(
        FeedTodoModuleDef,
        CreateTaskUcDef.command({ title: 'Хлеб' }),
        anna,
        trace(),
      ),
    );
    expectOk(
      await app.api.dispatch(
        FeedTodoModuleDef,
        AssignTaskUcDef.command({ taskId, assigneeId: BORIS }),
        anna,
        trace(),
      ),
    );

    const repo = new TaskJsonRepo(join(tasks, 'tasks.json'));
    return {
      service,
      tasks,
      serviceLog,
      appLog,
      app,
      launch,
      remove,
      stopService,
      serve,
      refuseAppend: (value: boolean) => {
        refuse = value;
      },
      assignee: async () => (await repo.findById(taskId))?.assigneeId,
    };
  };

  type World = Awaited<ReturnType<typeof world>>;

  /** Шаг 1: было ли событие у сервиса. */
  const step1 = async ({ service }: World, userId: string) => {
    const lines = await run(
      CLI,
      'oplog',
      join(service, 'oplog'),
      '--aggregate',
      userId,
      '--json',
    );
    const [found] = lines.split('\n').flatMap((line) => {
      const record: OperationRecord = JSON.parse(line);
      return record.events.map(({ eventId }) => ({
        eventId,
        correlationId: record.trace.correlationId,
      }));
    });
    if (found === undefined) throw new Error('события нет в журнале сервиса');
    return found;
  };

  /** Шаг 2: в ленте ли оно, какой номер и адресат. */
  const step2 = ({ service }: World, eventId: string) =>
    run('-e', SELECT, join(service, 'feed.db'), eventId);

  /** Шаг 3: докуда дочитало приложение. */
  const step3 = ({ tasks }: World): number =>
    JSON.parse(readFileSync(join(tasks, 'feed', 'users.json'), 'utf8')).cursor
      .seq;

  /** Шаг 4: что делала реакция приложения. */
  const step4 = ({ tasks }: World, correlationId: string) =>
    run(CLI, 'oplog', join(tasks, 'oplog'), '--request', correlationId);

  const seqOf = (row: string) => Number(/seq: (\d+)/.exec(row)?.[1]);

  it('не в ленте: шаг 2 — null, error сервиса называет eventId; перезапуск освобождает', async () => {
    const at = await world();
    at.refuseAppend(true);
    await at.remove(BORIS);
    await at.app.feeds.catchUp();

    const { eventId } = await step1(at, BORIS);
    expect(await step2(at, eventId)).toBe('null');
    expect(at.serviceLog.records).toContainEqual(
      expect.objectContaining({
        level: 'error',
        meta: expect.objectContaining({ eventIds: [eventId] }),
      }),
    );
    expect(await at.assignee()).toBe(BORIS);

    at.refuseAppend(false);
    await at.launch().feeds.catchUp();
    expect(await at.assignee()).toBeUndefined();
  });

  it('не забрано: закладка меньше номера, warn о пропаже; перезапуск освобождает', async () => {
    const at = await world();
    await at.remove(BORIS);
    await at.stopService();
    await at.app.feeds.catchUp();

    const { eventId } = await step1(at, BORIS);
    const row = await step2(at, eventId);
    expect(row).toContain('app: null');
    expect(step3(at)).toBeLessThan(seqOf(row));
    expect(at.appLog.records).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        message: expect.stringContaining('Издатель users не отвечает'),
      }),
    );
    expect(await at.assignee()).toBe(BORIS);

    at.serve();
    await at.launch().feeds.catchUp();
    expect(await at.assignee()).toBeUndefined();
  });

  it('реакция отказала: закладка дошла, шаг 4 — код отказа, error о пропуске', async () => {
    const at = await world();
    writeFileSync(join(at.tasks, 'tasks.json'), '{');
    await at.remove(BORIS);
    await at.app.feeds.catchUp();

    const { eventId, correlationId } = await step1(at, BORIS);
    expect(step3(at)).toBeGreaterThanOrEqual(seqOf(await step2(at, eventId)));
    const journal = await step4(at, correlationId);
    expect(journal).toContain('releaseRemovedUserTasks');
    expect(journal).toContain('SERVER_INTERNAL');
    expect(at.appLog.records).toContainEqual(
      expect.objectContaining({
        level: 'error',
        source: 'feed-reader',
        meta: expect.objectContaining({
          eventId,
          reaction: 'todo/releaseRemovedUserTasks',
        }),
      }),
    );
  });
});
