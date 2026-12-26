import { describe, expect, it } from 'bun:test';
import { existsSync } from 'node:fs';
import * as v from 'valibot';
import {
  type Audience,
  type CommandTransport,
  type EventFeed,
  MemoryEventFeed,
} from '#core/app/index';
import { OperationLogReader } from '#core/app/oplog/operation-log-reader';
import { UserCaller } from '#core/kernel/caller/caller';
import { ok } from '#core/kernel/result/result';
import { Trace } from '#core/kernel/trace/trace';
import { TEST_NOW } from '#core/testing/app-context';
import { expectOk } from '#core/testing/expect-result';
import { MemoryLogger } from '#core/testing/memory-logger';
import { useTempDir } from '#core/testing/temp-dir';
import { testEnvelope } from '#core/testing/test-envelope';
import { testUuid } from '#core/testing/test-uuid';
import { TaskJsonRepo } from '../backend/todo/index';
import {
  AssignTaskUcDef,
  CreateTaskUcDef,
} from '../platform/domain/todo/contract';
import { GetUserUcDef, UserEvents } from '../platform/domain/users/contract';
import type { AppUser } from '../platform/kernel/app-user';
import { FEED_EXAMPLE_APP, FeedTodoModuleDef } from './feed-example.app';
import { FeedExampleApp } from './feed-example.assembly';

const ANNA = testUuid(1);
const BORIS = testUuid(2);
const REACTION = 'releaseRemovedUserTasks';

describe('учебный пример ленты: читатель', () => {
  const dir = useTempDir('feed-example-assembly-');
  const clock = () => TEST_NOW;

  /** Сервис `users` объектом теста: лента в памяти, ответы — из `removed`. */
  const world = () => {
    const removed = new Set<string>();
    const feed = new MemoryEventFeed(clock);
    let down = false;
    const alive = () => {
      if (down) throw new Error('сервис лежит');
    };
    const transport: CommandTransport<AppUser> = {
      send: async (_module, command) => {
        alive();
        const { userId } = v.parse(GetUserUcDef.input, command.input);
        return ok({ userId, active: !removed.has(userId) });
      },
    };
    const source: EventFeed = {
      append: (entries) => feed.append(entries),
      read: async (app, after) => {
        alive();
        return feed.read(app, after);
      },
    };
    const logger = new MemoryLogger();
    const app = new FeedExampleApp(
      { mode: 'test', dataDir: dir().path, users: { feed: source, transport } },
      { logger, clock },
    );
    return {
      app,
      logger,
      removed,
      setDown: (value: boolean) => {
        down = value;
      },
      /** Удаление у издателя: событие уходит в ленту. */
      remove: async (userId: string) => {
        removed.add(userId);
        const envelope = testEnvelope(UserEvents.removed, { userId });
        await feed.append([{ envelope, to: 'all' }]);
        return envelope;
      },
      append: (
        envelope: ReturnType<typeof testEnvelope>,
        to: Audience = 'all',
      ) => feed.append([{ envelope, to }]),
    };
  };

  const anna = new UserCaller<AppUser>({ uuid: ANNA, hasRole: () => false });
  const trace = () => Trace.fromRequest({ requestId: crypto.randomUUID() });

  /** Задача Анны, назначенная Борису; ответ — кто теперь исполнитель. */
  const assigned = async ({ app }: ReturnType<typeof world>) => {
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
    const tasks = new TaskJsonRepo(dir().file('tasks.json'));
    return async () => (await tasks.findById(taskId))?.assigneeId;
  };

  const reactions = async () =>
    (await new OperationLogReader(dir().file('oplog')).read({})).filter(
      (r) => r.op === REACTION,
    );

  const loud = ({ logger }: ReturnType<typeof world>) =>
    logger.records.filter((r) => r.level === 'warn' || r.level === 'error');

  it('catchUp → append → catchUp: задача без исполнителя; та же запись ещё раз — без отказов', async () => {
    const at = world();
    const assignee = await assigned(at);
    await at.app.feeds.catchUp();
    const envelope = testEnvelope(UserEvents.removed, { userId: BORIS });
    await at.append(envelope);
    await at.app.feeds.catchUp();
    expect(await assignee()).toBeUndefined();

    await at.append(envelope);
    await at.app.feeds.catchUp();
    expect(await assignee()).toBeUndefined();
    expect((await reactions()).map((r) => r.result.ok)).toEqual([true, true]);
    expect(loud(at)).toEqual([]);
  });

  it('подписаны свои реакции start() — на событие реакция одна', async () => {
    const at = world();
    at.app.start();
    await at.app.feeds.catchUp();
    await at.remove(BORIS);
    await at.app.feeds.catchUp();
    expect(await reactions()).toHaveLength(1);
  });

  it('вести нет — первый catchUp освобождает задачу сверкой', async () => {
    const at = world();
    const assignee = await assigned(at);
    at.removed.add(BORIS);
    await at.app.feeds.catchUp();
    expect(await assignee()).toBeUndefined();
    expect(await reactions()).toEqual([]);
  });

  it('сервис лежит — catchUp возвращается с warn, задача на месте; ожил — освобождена', async () => {
    const at = world();
    const assignee = await assigned(at);
    at.setDown(true);
    await at.app.feeds.catchUp();
    expect(loud(at).map((r) => r.level)).toContain('warn');
    expect(await assignee()).toBe(BORIS);

    at.setDown(false);
    at.removed.add(BORIS);
    await at.app.feeds.catchUp();
    expect(await assignee()).toBeUndefined();
  });

  it('поля не по схеме — testEnvelope бросает', () => {
    expect(() =>
      testEnvelope(UserEvents.removed, { userId: 'не uuid' }),
    ).toThrow('userId');
  });

  it('listen() и stop(): событие доходит без catchUp', async () => {
    const at = world();
    const assignee = await assigned(at);
    await at.app.feeds.catchUp();
    // Сервис отвечает «активен»: освободить задачу может только весть.
    await at.append(testEnvelope(UserEvents.removed, { userId: BORIS }));
    at.app.listen();
    expect(() => at.app.listen()).toThrow('start()');
    const deadline = Date.now() + 2000;
    while ((await assignee()) !== undefined && Date.now() < deadline) {
      await Bun.sleep(5);
    }
    await at.app.stop();
    expect(await assignee()).toBeUndefined();
    expect(existsSync(dir().file('feed', 'users.json'))).toBe(true);
  });

  it('stop() до listen(): слушать уже нельзя', async () => {
    const { app } = world();
    await app.stop();
    expect(() => app.listen()).toThrow('stop()');
  });

  it('событие одному приложению: чужое не трогает, своё исполнено', async () => {
    const at = world();
    const assignee = await assigned(at);
    await at.app.feeds.catchUp();
    const envelope = testEnvelope(UserEvents.removed, { userId: BORIS });
    await at.append(envelope, { app: 'other-app' });
    await at.app.feeds.catchUp();
    expect(await assignee()).toBe(BORIS);
    await at.append(envelope, { app: FEED_EXAMPLE_APP });
    await at.app.feeds.catchUp();
    expect(await assignee()).toBeUndefined();
  });
});
