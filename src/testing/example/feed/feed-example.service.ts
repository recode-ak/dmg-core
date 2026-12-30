import { join } from 'node:path';
import { ApiApp } from '#core/app/api-app/api-app';
import { systemClock } from '#core/app/context';
import { InProcOutbox } from '#core/app/events/outbox';
import type { Feed } from '#core/app/feed/feed.types';
import { FeedSender } from '#core/app/feed/feed-sender';
import { route } from '#core/app/feed/route';
import { StoredOutbox } from '#core/app/feed/stored-outbox';
import { SqliteStore } from '#core/app/sqlite/sqlite-store';
import { createUsersModule, UserJsonRepo } from '../backend/users/index';
import {
  ExternalUsersModuleDef,
  UserEvents,
  UsersModuleDef,
} from '../platform/domain/users/contract';
import type { AppUser } from '../platform/kernel/app-user';
import type { AppEnv, AppPorts } from '../runners/assembly/app.types';
import { commandHandle, feedContext } from './feed-example.context';
import { USERS_APP } from './feed-example.users';

/**
 * Сервис `users` — издатель без своей базы: пользователи — в `users.json`,
 * события — в файл исходящих `outgoing.db`, откуда их относит `sender`;
 * команды — по HTTP. Раннер слушает `handle` (`hostname: '127.0.0.1'`), затем
 * `sender.start()`; при остановке — сервер, отписка от `start()`,
 * `sender.stop()`.
 * @see src/testing/example/feed/feed-example.service.test.ts
 */
export class UsersServiceApp {
  readonly api: ApiApp<AppUser>;
  readonly sender: FeedSender;
  readonly handle: (request: Request) => Promise<Response>;

  constructor(env: AppEnv & { readonly feed: Feed }, ports: AppPorts = {}) {
    const clock = ports.clock ?? systemClock;
    const outgoing = new SqliteStore({
      path: join(env.dataDir, 'outgoing.db'),
      modules: [UsersModuleDef],
      clock,
      outgoing: {
        modules: [ExternalUsersModuleDef],
        routes: [route(UserEvents.removed, 'all')],
      },
    });
    const context = feedContext(
      env,
      ports,
      (bus, logger) =>
        new StoredOutbox({
          store: outgoing,
          next: new InProcOutbox(bus),
          logger,
        }),
    );
    const startedAt = context.clock();
    const users = new UserJsonRepo(
      join(env.dataDir, 'users.json'),
      env.users.map((uuid) => ({
        uuid,
        status: 'active' as const,
        createdAt: startedAt,
        updatedAt: startedAt,
        version: 0,
      })),
    );
    this.api = new ApiApp(context, [
      {
        def: UsersModuleDef,
        create: (deps) => createUsersModule({ ...deps, users }),
      },
    ]);
    this.sender = new FeedSender({
      app: USERS_APP,
      feed: env.feed,
      stores: [outgoing],
      api: this.api,
      logger: context.logger,
      clock,
    });
    // Договор открывает всё, что в нём названо, и `removeUser` тоже: система
    // проходит без Policy, а входу вызывающий известен только с его слов.
    this.handle = commandHandle(
      (module, command, caller, trace) =>
        this.api.dispatchByName(module, command, caller, trace),
      [ExternalUsersModuleDef],
      context.logger,
    );
  }

  /** Подписывает реакции всех модулей; возвращает остановку. */
  start(): () => Promise<void> {
    return this.api.subscribe();
  }
}
