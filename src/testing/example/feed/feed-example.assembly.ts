import { join } from 'node:path';
import { ApiApp } from '#core/app/api-app/api-app';
import { InProcOutbox } from '#core/app/events/outbox';
import type { Feed } from '#core/app/feed/feed.types';
import { FeedReader } from '#core/app/feed/feed-reader';
import { FeedSender } from '#core/app/feed/feed-sender';
import { route } from '#core/app/feed/route';
import { SqliteStore } from '#core/app/sqlite/sqlite-store';
import { JsonFile } from '#core/app/storage/json-file';
import { Trace } from '#core/kernel/trace/trace';
import { createTodoModule } from '../backend/todo/index';
import { TaskSqliteRepo } from '../backend/todo/infra/task.sqlite-repo';
import {
  ReleaseInactiveAssigneesJobDef,
  TaskEvents,
} from '../platform/domain/todo/contract';
import type { AppUser } from '../platform/kernel/app-user';
import type { AppEnv, AppPorts } from '../runners/assembly/app.types';
import {
  ExternalTodoModuleDef,
  FEED_EXAMPLE_APP,
  FeedTodoModuleDef,
} from './feed-example.app';
import { commandHandle, feedContext } from './feed-example.context';
import {
  type UsersSource,
  usersEvents,
  usersModule,
} from './feed-example.users';

export type FeedExampleEnv = Pick<AppEnv, 'mode' | 'dataDir'> & {
  readonly users: UsersSource;
  /** Шина: сюда уходят события задач, отсюда приходят соседские. */
  readonly feed: Feed;
};

/**
 * Приложение `todo`: задачи — в базе `todo.db`, слушает сервис `users` и само
 * отдаёт событие назначения. Реакция `releaseRemovedUserTasks` — весть,
 * задание `releaseInactiveAssignees` — сверка. Ни то, ни другое не меняется.
 *
 * Сверка делает меньше реакции: возвращает задачи, назначенные удалённому, а
 * его собственные в архив не уберёт. В продукте она обязана покрыть всё:
 * потерянная весть не повторится.
 *
 * Раннер слушает `handle`, затем `sender.start()`; при остановке — `stop()`,
 * сервер, отписка от `start()`, `sender.stop()`.
 * @see src/testing/example/feed/feed-example.assembly.test.ts
 */
export class FeedExampleApp {
  readonly api: ApiApp<AppUser>;
  readonly feeds: FeedReader;
  readonly sender: FeedSender;
  readonly handle: (request: Request) => Promise<Response>;

  constructor(env: FeedExampleEnv, ports: AppPorts = {}) {
    const context = feedContext(env, ports, (bus) => new InProcOutbox(bus));
    const store = new SqliteStore({
      path: join(env.dataDir, 'todo.db'),
      modules: [FeedTodoModuleDef],
      clock: context.clock,
      outgoing: {
        modules: [ExternalTodoModuleDef],
        routes: [route(TaskEvents.assigned, 'all')],
      },
    });
    const tasks = new TaskSqliteRepo(store);
    this.api = new ApiApp(context, [
      usersModule(env.users, FEED_EXAMPLE_APP, context.logger),
      {
        def: FeedTodoModuleDef,
        create: (deps) =>
          createTodoModule({ ...deps, tasks }, FeedTodoModuleDef),
      },
    ]);
    this.sender = new FeedSender({
      app: FEED_EXAMPLE_APP,
      feed: env.feed,
      stores: [store],
      api: this.api,
      logger: context.logger,
      clock: context.clock,
    });
    this.handle = commandHandle(
      (module, command, caller, trace) =>
        this.api.dispatchByName(module, command, caller, trace),
      [ExternalTodoModuleDef],
      context.logger,
    );
    this.feeds = new FeedReader({
      app: FEED_EXAMPLE_APP,
      api: this.api,
      context,
      feed: env.feed,
      publishers: [
        {
          ...usersEvents,
          progress: new JsonFile(join(env.dataDir, 'feed', 'users.json')),
          // То же задание раннер ставит и в расписание (`ScheduledJobRunner`,
          // в примере раннера нет): весть, потерянную самим сервисом,
          // приложение не заметит — поднимет только расписание.
          resync: () =>
            this.api.runJob(
              FeedTodoModuleDef,
              ReleaseInactiveAssigneesJobDef,
              Trace.forJob(ReleaseInactiveAssigneesJobDef),
            ),
        },
      ],
    });
  }

  /**
   * Подписывает реакции на события своих модулей; возвращает отписку. Соседа
   * не слушает: это `listen()`.
   */
  start(): () => Promise<void> {
    return this.api.subscribe();
  }

  /**
   * Слушать соседа. Зовёт только постоянный процесс, после подписок
   * уведомлений: разовая CLI забрала бы событие, а сообщить о нём ей нечем.
   */
  listen(): void {
    this.feeds.start();
  }

  /**
   * Перестаёт слушать, начатому событию даёт закончить; потом — отписка от
   * `start()`: событие своего модуля из последней реакции ещё нужно доставить.
   */
  async stop(): Promise<void> {
    await this.feeds.stop();
  }
}
