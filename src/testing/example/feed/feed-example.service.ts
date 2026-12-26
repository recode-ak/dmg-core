import { join } from 'node:path';
import * as v from 'valibot';
import { ApiApp } from '#core/app/api-app/api-app';
import { systemClock } from '#core/app/context';
import type { EventFeed } from '#core/app/feed/feed.types';
import { FeedOutbox } from '#core/app/feed/feed-outbox';
import { route } from '#core/app/feed/route';
import { CommandEndpoint } from '#core/app/remote/command-endpoint';
import { SqliteEventFeed } from '#core/app/sqlite/sqlite-event-feed';
import { Caller } from '#core/kernel/caller/caller';
import { createUsersModule, UserMemoryRepo } from '../backend/users/index';
import {
  ExternalUsersModuleDef,
  UserEvents,
  UsersModuleDef,
} from '../platform/domain/users/contract';
import type { AppUser } from '../platform/kernel/app-user';
import type { AppEnv, AppPorts } from '../runners/assembly/app.types';
import { feedContext } from './feed-example.context';

const Subject = v.object({ uuid: v.string() });

/** По сети приходит только `uuid`, а операции ждут `AppUser`: ролей нет. */
const withoutRoles = (subject: unknown): AppUser => ({
  uuid: v.parse(Subject, subject).uuid,
  hasRole: () => false,
});

/**
 * Сервис `users` — издатель: его события уходят соседям лентой, команды —
 * по HTTP. Адрес и порт `handle` — дело раннера (`hostname: '127.0.0.1'`).
 * @see src/testing/example/feed/feed-example.service.test.ts
 */
export class UsersServiceApp {
  readonly api: ApiApp<AppUser>;
  readonly feed: EventFeed;
  readonly handle: (request: Request) => Promise<Response>;

  constructor(
    env: AppEnv,
    ports: AppPorts & { readonly feed?: EventFeed } = {},
  ) {
    const clock = ports.clock ?? systemClock;
    const feed =
      ports.feed ?? new SqliteEventFeed(join(env.dataDir, 'feed.db'), clock);
    const context = feedContext(
      env,
      ports,
      (bus, logger) =>
        new FeedOutbox({
          bus,
          feed,
          logger,
          modules: [ExternalUsersModuleDef],
          routes: [route(UserEvents.removed, 'all')],
        }),
    );
    const startedAt = context.clock();
    const users = new UserMemoryRepo(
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
    this.feed = feed;
    // Договор открывает всё, что в нём названо, и `removeUser` тоже: система
    // проходит без Policy, а входу вызывающий известен только с его слов.
    this.handle = new CommandEndpoint(
      {
        dispatchByName: (module, command, caller, trace) =>
          this.api.dispatchByName(
            module,
            command,
            Caller.fromJSON(caller.toJSON(), withoutRoles),
            trace,
          ),
      },
      [ExternalUsersModuleDef],
      context.logger,
      { feed },
    ).handle;
  }

  /** Подписывает реакции всех модулей; возвращает остановку. */
  start(): () => void {
    return this.api.subscribe();
  }
}
