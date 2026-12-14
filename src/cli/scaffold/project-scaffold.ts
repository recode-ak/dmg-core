import { join } from 'node:path';
import { GenError } from '../../gen/cli';
import type { GenPlan } from '../../gen/plan';
import { LaunchCatalog } from '../launch/launch-catalog';
import { LaunchPlan } from '../launch/launch-plan';
import { LAUNCH_TEMPLATES } from '../launch/launch-templates';
import { AppSources } from './app-sources';
import { ProjectFiles } from './project-files';
import type { ScaffoldFile, ScaffoldOptions } from './project-scaffold.types';
import { ScaffoldLayout } from './scaffold-layout';

/** Имя пакета npm: строчные, без пробелов, необязательный scope. */
const PACKAGE_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;

/** Имя приложения (`AppDef`) — имя пакета без scope: сегмент `id` графа и часть имени константы. */
const APP_NAME = /^[a-z][a-z0-9-]*$/;

/**
 * Каркас нового проекта (`dmg-core init --profile`) как план файлов:
 * конфиги проекта, листы контура из каталога ядра (`LaunchCatalog`) и
 * исходники по раскладке профиля (`ScaffoldLayout`). План ничего не пишет —
 * запись делает `applyPlan` (без перезаписи: коллизия — ошибка, ничего не
 * записано). Неверное имя проекта — `GenError` (ошибка ввода CLI, как у `gen`).
 */
export class ProjectScaffold {
  constructor(private readonly options: ScaffoldOptions) {
    if (!PACKAGE_NAME.test(options.name)) {
      throw new GenError(`Имя проекта «${options.name}» — не имя пакета npm`);
    }
    const appName = options.name.replace(/^@[^/]+\//, '');
    if (!APP_NAME.test(appName)) {
      throw new GenError(
        `Имя проекта «${options.name}» не годится в имя приложения: имя пакета без scope — «${appName}» — должно соответствовать ^[a-z][a-z0-9-]*$`,
      );
    }
  }

  plan(): GenPlan {
    const { profile, name, pkg, root = '.' } = this.options;
    const layout = ScaffoldLayout.of(profile, name);
    const files = [
      ...new ProjectFiles(name, pkg, layout).files(),
      ...ProjectScaffold.sheets(name),
      ...new AppSources(layout).files(),
    ];
    return {
      files: files.map((file) => ({
        path: join(root, file.path),
        content: file.content,
      })),
      edits: [],
    };
  }

  /** Листы контура нового проекта: все листы ядра, ничего своего ещё нет */
  private static sheets(name: string): readonly ScaffoldFile[] {
    const catalog = new LaunchCatalog({ name, owned: [LAUNCH_TEMPLATES] });
    return new LaunchPlan(catalog, {
      read: () => undefined,
      graphs: [],
    }).build().files;
  }
}
