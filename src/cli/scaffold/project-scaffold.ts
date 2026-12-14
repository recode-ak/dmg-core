import { join } from 'node:path';
import { GenError } from '../../gen/cli';
import type { GenPlan } from '../../gen/plan';
import { LaunchCatalog } from '../launch/launch-catalog';
import { LaunchPlan } from '../launch/launch-plan';
import type { LaunchPlanResult } from '../launch/launch-plan.types';
import { LAUNCH_TEMPLATES } from '../launch/launch-templates';
import { AppSources } from './app-sources';
import { ProjectFiles } from './project-files';
import type { ScaffoldOptions } from './project-scaffold.types';
import { ScaffoldLayout } from './scaffold-layout';

/** Имя пакета npm: строчные, без пробелов, необязательный scope. */
const PACKAGE_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;

/** Имя приложения (`AppDef`) — имя пакета без scope: сегмент `id` графа и часть имени константы. */
const APP_NAME = /^[a-z][a-z0-9-]*$/;

/**
 * Каркас нового проекта (`dmg-core init --profile`) как план файлов:
 * конфиги проекта, листы контура — план `LaunchPlan` по каталогу ядра и
 * состоянию проекта — и исходники по раскладке профиля (`ScaffoldLayout`). План ничего не пишет —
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
      ...this.sheets().files,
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

  /**
   * План листов контура: исходы, якорь планов и строки «Впиши» — те же, что
   * у `dmg-core launch`; у пустого проекта создаются все листы ядра.
   */
  sheets(): LaunchPlanResult {
    const { name, project = { read: () => undefined, graphs: [] } } =
      this.options;
    const catalog = new LaunchCatalog({ name, owned: [LAUNCH_TEMPLATES] });
    return new LaunchPlan(catalog, project).build();
  }
}
