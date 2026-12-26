// То, что отдаёт подключающимся пакет сервиса: модуль и события.
import type { ModuleFactory } from '#core/app/api-app/api-app.types';
import { type CommandTransport, ModuleApi } from '#core/app/client/module-api';
import type { Logger } from '#core/app/context';
import type { Published } from '#core/app/feed/feed.types';
import { HttpCommandTransport } from '#core/app/remote/http-command-transport';
import { remoteModule } from '#core/app/remote/remote-module';
import type { Identified } from '#core/kernel/caller/caller';
import { ExternalUsersModuleDef } from '../platform/domain/users/contract';

/** Имя сервиса: им он пишет в шину, по нему соседи читают его события. */
export const USERS_APP = 'users';

/** Где сервис `users`: адрес — или готовый транспорт (тест, встраивание). */
export type UsersSource =
  | { readonly url: string }
  | { readonly transport: CommandTransport };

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
      ? new HttpCommandTransport({ url: source.url, app, logger })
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
export const usersEvents: Published = {
  name: USERS_APP,
  modules: [ExternalUsersModuleDef],
};
