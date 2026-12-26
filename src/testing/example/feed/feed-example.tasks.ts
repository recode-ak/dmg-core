// То, что отдаёт подключающимся пакет сервиса задач: модуль и события.
import type { ModuleFactory } from '#core/app/api-app/api-app.types';
import { type CommandTransport, ModuleApi } from '#core/app/client/module-api';
import type { Logger } from '#core/app/context';
import type { Published } from '#core/app/feed/feed.types';
import { HttpCommandTransport } from '#core/app/remote/http-command-transport';
import { remoteModule } from '#core/app/remote/remote-module';
import type { Identified } from '#core/kernel/caller/caller';
import { ExternalTodoModuleDef, FEED_EXAMPLE_APP } from './feed-example.app';

/** Где сервис задач: адрес — или готовый транспорт (тест, встраивание). */
export type TasksSource =
  | { readonly url: string }
  | { readonly transport: CommandTransport };

/** Модуль `todo` соседа; `app` — имя соседа. */
export function tasksModule<U extends Identified>(
  source: TasksSource,
  app: string,
  logger: Logger,
): ModuleFactory<U> {
  const transport =
    'url' in source
      ? new HttpCommandTransport({ url: source.url, app, logger })
      : source.transport;
  return {
    def: ExternalTodoModuleDef,
    create: (deps) =>
      remoteModule(
        ExternalTodoModuleDef,
        new ModuleApi(ExternalTodoModuleDef, transport, logger),
        deps,
      ),
  };
}

/** События задач для `FeedReader` соседа. */
export const tasksEvents: Published = {
  name: FEED_EXAMPLE_APP,
  modules: [ExternalTodoModuleDef],
};
