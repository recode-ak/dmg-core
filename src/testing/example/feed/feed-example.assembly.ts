import { join } from 'node:path';
import { ApiApp } from '#core/app/api-app/api-app';
import { InProcOutbox } from '#core/app/events/outbox';
import { FeedReader } from '#core/app/feed/feed-reader';
import { JsonFile } from '#core/app/storage/json-file';
import { Trace } from '#core/kernel/trace/trace';
import { createTodoModule, TaskJsonRepo } from '../backend/todo/index';
import { ReleaseInactiveAssigneesJobDef } from '../platform/domain/todo/contract';
import type { AppUser } from '../platform/kernel/app-user';
import type { AppEnv, AppPorts } from '../runners/assembly/app.types';
import { FEED_EXAMPLE_APP, FeedTodoModuleDef } from './feed-example.app';
import { feedContext } from './feed-example.context';
import {
  type UsersSource,
  usersEvents,
  usersModule,
} from './feed-example.users';

export type FeedExampleEnv = Pick<AppEnv, 'mode' | 'dataDir'> & {
  readonly users: UsersSource;
};

/**
 * Приложение `todo`, которое слушает сервис `users`: реакция
 * `releaseRemovedUserTasks` — весть, задание `releaseInactiveAssignees` —
 * сверка. Ни то, ни другое не меняется.
 * @see src/testing/example/feed/feed-example.assembly.test.ts
 */
export class FeedExampleApp {
  readonly api: ApiApp<AppUser>;
  readonly feeds: FeedReader;

  constructor(env: FeedExampleEnv, ports: AppPorts = {}) {
    const context = feedContext(env, ports, (bus) => new InProcOutbox(bus));
    const tasks = new TaskJsonRepo(join(env.dataDir, 'tasks.json'));
    this.api = new ApiApp(context, [
      usersModule(env.users, FEED_EXAMPLE_APP, context.logger),
      {
        def: FeedTodoModuleDef,
        create: (deps) =>
          createTodoModule({ ...deps, tasks }, FeedTodoModuleDef),
      },
    ]);
    this.feeds = new FeedReader({
      app: FEED_EXAMPLE_APP,
      api: this.api,
      context,
      publishers: [
        {
          ...usersEvents(env.users),
          progress: new JsonFile(join(env.dataDir, 'feed', 'users.json')),
          // То же задание стоит и в расписании: весть, потерянную самим
          // сервисом, поднимет только оно.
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

  /** Подписывает реакции всех модулей; возвращает остановку. */
  start(): () => void {
    return this.api.subscribe();
  }

  /**
   * Слушать соседа. Зовёт только бот, после подписок уведомлений: разовая CLI
   * забрала бы событие, а сообщить о нём ей нечем.
   */
  listen(): void {
    this.feeds.start();
  }

  async stop(): Promise<void> {
    await this.feeds.stop();
  }
}
