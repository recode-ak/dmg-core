import { join } from 'node:path';
import * as v from 'valibot';
import { ApiApp } from '#core/app/api-app/api-app';
import { EventSubscriber } from '#core/app/events/event-subscriber';
import { InProcOutbox } from '#core/app/events/outbox';
import type { Feed } from '#core/app/feed/feed.types';
import { FeedReader } from '#core/app/feed/feed-reader';
import { JsonFile } from '#core/app/storage/json-file';
import { Lock } from '#core/app/uow/lock';
import { SystemCaller } from '#core/kernel/caller/caller';
import { ok } from '#core/kernel/result/result';
import { Trace } from '#core/kernel/trace/trace';
import {
  GetTaskAssigneeUcDef,
  TaskEvents,
} from '../platform/domain/todo/contract';
import {
  ExternalUsersModuleDef,
  GetUserUcDef,
  UserEvents,
} from '../platform/domain/users/contract';
import type { AppUser } from '../platform/kernel/app-user';
import type { AppEnv, AppPorts } from '../runners/assembly/app.types';
import { ExternalTodoModuleDef } from './feed-example.app';
import { feedContext } from './feed-example.context';
import {
  type TasksSource,
  tasksEvents,
  tasksModule,
} from './feed-example.tasks';
import {
  type UsersSource,
  usersEvents,
  usersModule,
} from './feed-example.users';

/** Имя бота: им он читает шину и называется сервисам. */
export const FEED_BOT_APP = 'example-bot';

export type FeedBotEnv = Pick<AppEnv, 'mode' | 'dataDir'> & {
  readonly users: UsersSource;
  readonly tasks: TasksSource;
  readonly feed: Feed;
  /** Канал сообщений. */
  readonly send: (chat: string, text: string) => Promise<void>;
};

const Chats = v.record(v.string(), v.string());

/** Чаты людей: `chats.json`, пользователь → чат. */
class BotChats {
  private readonly lock = new Lock();

  constructor(private readonly file: JsonFile) {}

  async all(): Promise<Readonly<Record<string, string>>> {
    const raw = await this.file.read();
    return raw === undefined ? {} : v.parse(Chats, raw);
  }

  async of(userId: string): Promise<string | undefined> {
    return (await this.all())[userId];
  }

  /** Повтор безвреден; чата нет — файл не трогается. */
  forget(userId: string): Promise<void> {
    return this.lock.run(async () => {
      const { [userId]: gone, ...rest } = await this.all();
      if (gone !== undefined) await this.file.write(rest);
    });
  }
}

/**
 * Бот: своих модулей и записей нет, оба соседа — удалённые. Весть о назначении
 * могла пролежать — перед сообщением он переспрашивает, кто исполнитель.
 * @see src/testing/example/feed/feed-example.bot.test.ts
 */
export class FeedBotApp {
  readonly api: ApiApp<AppUser>;
  readonly feeds: FeedReader;
  private readonly chats: BotChats;
  private readonly subscriber: EventSubscriber;
  private readonly send: FeedBotEnv['send'];

  constructor(env: FeedBotEnv, ports: AppPorts = {}) {
    const context = feedContext(env, ports, (bus) => new InProcOutbox(bus));
    this.chats = new BotChats(new JsonFile(join(env.dataDir, 'chats.json')));
    this.send = env.send;
    this.subscriber = new EventSubscriber(context, 'bot');
    this.api = new ApiApp(context, [
      usersModule(env.users, FEED_BOT_APP, context.logger),
      tasksModule(env.tasks, FEED_BOT_APP, context.logger),
    ]);
    this.feeds = new FeedReader({
      app: FEED_BOT_APP,
      api: this.api,
      context,
      feed: env.feed,
      publishers: [
        {
          ...usersEvents,
          progress: new JsonFile(join(env.dataDir, 'feed', 'users.json')),
          resync: () => this.forgetRemoved(),
        },
        {
          ...tasksEvents,
          progress: new JsonFile(
            join(env.dataDir, 'feed', `${tasksEvents.name}.json`),
          ),
          // Приводить нечего: сверка сообщений не шлёт.
          resync: async () => ok(),
        },
      ],
    });
  }

  /** Подписывает уведомления; возвращает отписку. Соседей слушает `listen()`. */
  start(): () => void {
    this.subscriber.on(TaskEvents.assigned, (event, trace) =>
      this.assigned(event.payload, trace),
    );
    this.subscriber.on(UserEvents.removed, (event) =>
      this.chats.forget(event.payload.userId),
    );
    return () => this.subscriber.close();
  }

  /** Слушать соседей — после `start()`. */
  listen(): void {
    this.feeds.start();
  }

  /** Перестаёт слушать, начатому событию даёт закончить. */
  async stop(): Promise<void> {
    await this.feeds.stop();
  }

  private async assigned(
    { taskId, assigneeId }: { taskId: string; assigneeId: string },
    trace: Trace,
  ): Promise<void> {
    const found = await this.api.dispatch(
      ExternalTodoModuleDef,
      GetTaskAssigneeUcDef.command({ taskId }),
      this.caller('assigned'),
      trace,
    );
    // Сообщение не повторяется: отказ виден только в логе.
    if (!found.ok) throw new Error(`getTaskAssignee: ${found.error.code}`);
    if (found.value.assigneeId !== assigneeId) return;
    const chat = await this.chats.of(assigneeId);
    if (chat === undefined) return;
    await this.send(chat, `Тебе назначена задача ${taskId}`);
  }

  /** Сверка `users`: забывает чаты тех, кого больше нет. */
  private async forgetRemoved() {
    for (const userId of Object.keys(await this.chats.all())) {
      const user = await this.api.dispatch(
        ExternalUsersModuleDef,
        GetUserUcDef.command({ userId }),
        this.caller('resync'),
        Trace.fromRequest({ requestId: crypto.randomUUID() }),
      );
      if (!user.ok) return user;
      if (!user.value.active) await this.chats.forget(userId);
    }
    return ok();
  }

  private caller(name: string): SystemCaller<AppUser> {
    return new SystemCaller<AppUser>({ kind: 'app', module: 'bot', name });
  }
}
