// То, что отдаёт читателю пакет сервиса: модуль и события.
import type { ModuleFactory } from '#core/app/api-app/api-app.types';
import { type CommandTransport, ModuleApi } from '#core/app/client/module-api';
import type { Logger } from '#core/app/context';
import type { FeedSource, Published } from '#core/app/feed/feed.types';
import { HttpFeedSource } from '#core/app/feed/http-feed-source';
import { HttpCommandTransport } from '#core/app/remote/http-command-transport';
import { remoteModule } from '#core/app/remote/remote-module';
import type { Identified } from '#core/kernel/caller/caller';
import { ExternalUsersModuleDef } from '../platform/domain/users/contract';

/**
 * Где сервис `users`: адрес — или готовые лента и транспорт (тест,
 * встраивание).
 */
export type UsersSource =
  | { readonly url: string }
  | {
      readonly feed: FeedSource;
      readonly transport: CommandTransport;
    };

/**
 * Модуль `users` для `ApiApp` соседа: команды уходят в сервис. `app` — имя
 * соседа, то же, что у его `FeedReader`.
 */
export function usersModule<U extends Identified>(
  source: UsersSource,
  app: string,
  logger: Logger,
): ModuleFactory<U> {
  const transport =
    'url' in source
      ? new HttpCommandTransport({
          url: source.url,
          app,
          logger,
        })
      : source.transport;
  return {
    def: ExternalUsersModuleDef,
    create: (deps) =>
      remoteModule(
        ExternalUsersModuleDef,
        new ModuleApi(ExternalUsersModuleDef, transport, logger),
        deps,
      ),
  };
}

/** События `users` для `FeedReader` соседа. */
export function usersEvents(source: UsersSource): Published {
  return {
    name: 'users',
    modules: [ExternalUsersModuleDef],
    source: 'url' in source ? new HttpFeedSource(source) : source.feed,
  };
}
