import { resolve } from 'node:path';
import type { GraphApp } from '../graph/domain/graph-app.types';

/** Отказ загрузки файла приложения или версии: сообщение — пользователю, код 1. */
export class AppLoadError extends Error {}

/**
 * Загрузчик входа графа (D-96): `export default` вида `GraphApp` из файла
 * проекта и версия приложения из `package.json` корня. Общий для `graph` и
 * `docs gen`; префикс сообщений — имя команды.
 * @see src/cli/main-graph.test.ts
 * @see src/cli/app-loader.test.ts
 */
export class AppLoader {
  constructor(
    private readonly root: string,
    private readonly command: string,
  ) {}

  // Форма проверяется по признакам, а не `instanceof`: файл проекта и CLI
  // могут получить разные экземпляры пакета.
  async load(file: string): Promise<GraphApp> {
    const path = resolve(this.root, file);
    if (!(await Bun.file(path).exists())) {
      throw new AppLoadError(`${this.command}: нет файла ${file}`);
    }
    const entry: { default?: Partial<GraphApp> } = await import(path);
    const app = entry.default;
    const providers = app?.providers ?? [];
    if (app?.def?.dmg !== 'app' || !Array.isArray(providers)) {
      throw new AppLoadError(
        `${this.command}: ${file} — нужен export default { def: AppDef, providers?: GraphProvider[] }`,
      );
    }
    return { def: app.def, providers };
  }

  /** Версия приложения — `version` из `package.json` проекта; не выдумывается. */
  async version(): Promise<string> {
    const manifest = Bun.file(resolve(this.root, 'package.json'));
    const found: { version?: unknown } = (await manifest.exists())
      ? await manifest.json()
      : {};
    if (typeof found.version !== 'string' || found.version === '') {
      throw new AppLoadError(
        `${this.command}: в package.json проекта нет version`,
      );
    }
    return found.version;
  }
}
