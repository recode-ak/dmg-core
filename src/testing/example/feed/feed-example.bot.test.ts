// Три приложения на одной шине в памяти: сервис `users` (издатель на JSON),
// задачи (издатель на SQLite) и бот, читающий обоих. Сети нет.
import { describe, expect, it } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { type CommandTransport, MemoryFeed } from '#core/app/index';
import { JsonFile } from '#core/app/storage/json-file';
import type { Caller } from '#core/kernel/caller/caller';
import { SystemCaller, UserCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import { expectOk } from '#core/testing/expect-result';
import { MemoryLogger } from '#core/testing/memory-logger';
import { useTempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import {
  AssignTaskUcDef,
  CreateTaskUcDef,
  GetTaskAssigneeUcDef,
} from '../platform/domain/todo/contract';
import {
  RemoveUserUcDef,
  UsersModuleDef,
} from '../platform/domain/users/contract';
import type { AppUser } from '../platform/kernel/app-user';
import { FEED_EXAMPLE_APP, FeedTodoModuleDef } from './feed-example.app';
import { FeedExampleApp } from './feed-example.assembly';
import { FeedBotApp } from './feed-example.bot';
import { UsersServiceApp } from './feed-example.service';
import { USERS_APP } from './feed-example.users';

const [ANNA, BORIS, VERA] = [testUuid(1), testUuid(2), testUuid(3)];

describe('учебный пример шины: три приложения без сети', () => {
  const dir = useTempDir('feed-example-bot-');
  const trace = () => Trace.fromRequest({ requestId: crypto.randomUUID() });
  const anna = new UserCaller<AppUser>({ uuid: ANNA, hasRole: () => false });
  const system = new SystemCaller<AppUser>({
    kind: 'app',
    module: 'test',
    name: 'admin',
  });

  /** Команды соседа без сети: прямо в его `api`. */
  const direct = (
    api: () => UsersServiceApp['api'],
    asked: { count: number },
  ): CommandTransport => ({
    send: async (module, command, caller, at) => {
      asked.count += 1;
      return api().dispatchByName(
        module,
        command,
        caller as Caller<AppUser>,
        at,
      );
    },
  });

  /** Три приложения на одной шине; чат есть только у Бориса. */
  const world = async () => {
    const logger = new MemoryLogger();
    const feed = new MemoryFeed({ clock: Date.now });
    for (const name of ['users', 'tasks', 'bot']) mkdirSync(dir().file(name));
    const users: UsersServiceApp = new UsersServiceApp(
      {
        mode: 'test',
        dataDir: dir().file('users'),
        users: [ANNA, BORIS, VERA],
        feed,
      },
      { logger },
    );
    const asked = { users: { count: 0 }, botUsers: { count: 0 } };
    const tasks: FeedExampleApp = new FeedExampleApp(
      {
        mode: 'test',
        dataDir: dir().file('tasks'),
        users: { transport: direct(() => users.api, asked.users) },
        feed,
      },
      { logger },
    );
    feed.attach(USERS_APP, users.sender);
    feed.attach(FEED_EXAMPLE_APP, tasks.sender);
    const chats = new JsonFile(dir().file('bot', 'chats.json'));
    await chats.write({ [BORIS]: 'chat-boris' });
    const sent: (readonly [string, string])[] = [];
    const bot = new FeedBotApp(
      {
        mode: 'test',
        dataDir: dir().file('bot'),
        feed,
        tasks: { transport: direct(() => tasks.api, { count: 0 }) },
        users: { transport: direct(() => users.api, asked.botUsers) },
        send: async (chat, text) => {
          sent.push([chat, text]);
        },
      },
      { logger },
    );
    users.start();
    tasks.start();
    bot.start();
    return { users, tasks, bot, feed, logger, sent, chats, asked };
  };

  type World = Awaited<ReturnType<typeof world>>;

  /** Задача Анны, назначенная Борису. */
  const assigned = async ({ tasks }: World) => {
    const { taskId } = expectOk(
      await tasks.api.dispatch(
        FeedTodoModuleDef,
        CreateTaskUcDef.command({ title: 'Хлеб' }),
        anna,
        trace(),
      ),
    );
    const assign = async (assigneeId: string) =>
      expectOk(
        await tasks.api.dispatch(
          FeedTodoModuleDef,
          AssignTaskUcDef.command({ taskId, assigneeId }),
          anna,
          trace(),
        ),
      );
    await assign(BORIS);
    const assignee = async () =>
      expectOk(
        await tasks.api.dispatch(
          FeedTodoModuleDef,
          GetTaskAssigneeUcDef.command({ taskId }),
          system,
          trace(),
        ),
      ).assigneeId;
    return { taskId, assign, assignee };
  };

  const remove = async ({ users }: World, userId: string) =>
    expectOk(
      await users.api.dispatch(
        UsersModuleDef,
        RemoveUserUcDef.command({ userId }),
        system,
        trace(),
      ),
    );

  const loud = ({ logger }: World) =>
    logger.records.filter((r) => r.level === 'warn' || r.level === 'error');

  const bookmark = async (app: string) =>
    (await Bun.file(dir().file('bot', 'feed', `${app}.json`)).json()).cursor;

  it('назначили — боту одно сообщение; удалён — задача без исполнителя, чат забыт; закладки двух издателей', async () => {
    const at = await world();
    await at.tasks.feeds.catchUp();
    await at.bot.feeds.catchUp();
    const { taskId, assignee } = await assigned(at);
    await at.bot.feeds.catchUp();
    expect(at.sent).toEqual([['chat-boris', expect.stringContaining(taskId)]]);

    await remove(at, BORIS);
    await at.tasks.feeds.catchUp();
    await at.bot.feeds.catchUp();
    expect(await assignee()).toBeUndefined();
    expect(await at.chats.read()).toEqual({});
    expect(at.sent).toHaveLength(1);
    expect(await bookmark('users')).toMatchObject({ seq: expect.any(Number) });
    expect(await bookmark(FEED_EXAMPLE_APP)).toMatchObject({
      seq: expect.any(Number),
    });
    expect(loud(at)).toEqual([]);
  });

  it('назначение снято до чтения — бот молчит', async () => {
    const at = await world();
    await at.bot.feeds.catchUp();
    const { assign } = await assigned(at);
    await assign(VERA);
    await at.bot.feeds.catchUp();
    expect(at.sent).toEqual([]);
    // Обе вести прочитаны, а не ещё в пути.
    expect((await bookmark(FEED_EXAMPLE_APP)).seq).toBe(2);
    expect(loud(at)).toEqual([]);
  });

  it('users молчит — события задач доходят; вернулся — одна сверка', async () => {
    const at = await world();
    await at.bot.feeds.catchUp();
    expect(at.asked.botUsers.count).toBe(1);

    at.feed.silence(USERS_APP);
    await assigned(at);
    await at.bot.feeds.catchUp();
    await at.bot.feeds.catchUp();
    expect(at.sent).toHaveLength(1);
    expect(at.asked.botUsers.count).toBe(1);
    expect(loud(at).map((r) => r.message)).toEqual([
      'События издателя users не приходят: молчит',
    ]);

    await at.users.sender.flush();
    await at.bot.feeds.catchUp();
    await at.bot.feeds.catchUp();
    expect(at.asked.botUsers.count).toBe(2);
  });

  it('вести об удалении не было — сверка при запуске забывает чат', async () => {
    const at = await world();
    await remove(at, BORIS);
    await at.bot.feeds.catchUp();
    expect(await at.chats.read()).toEqual({});
    expect(at.sent).toEqual([]);
  });

  it('listen() и stop(): весть доходит без catchUp, закладки записаны', async () => {
    const at = await world();
    await at.bot.feeds.catchUp();
    const { taskId } = await assigned(at);
    at.bot.listen();
    const deadline = Date.now() + 5000;
    while (at.sent.length === 0 && Date.now() < deadline) await Bun.sleep(5);
    await at.bot.stop();
    expect(at.sent).toEqual([['chat-boris', expect.stringContaining(taskId)]]);
  });
});
