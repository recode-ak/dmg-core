import { readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { applyPlan } from '../gen/apply';
import { ProjectConfig, ProjectConfigError } from '../gen/project-config';
import type { DocsResult } from './docs-command.types';
import { LaunchCatalog, LaunchCatalogError } from './launch/launch-catalog';
import { LaunchPlan } from './launch/launch-plan';
import type {
  LaunchPlanResult,
  LaunchProject,
} from './launch/launch-plan.types';
import { LAUNCH_TEMPLATES } from './launch/launch-templates';

/** Разобранные аргументы `launch`; `items` нет — все пункты */
type LaunchArgs = {
  readonly write: boolean;
  readonly items?: readonly string[];
};

/** Ошибка ввода `launch`: сообщение — пользователю, код 2 */
class LaunchArgsError extends Error {}

/**
 * Команда `dmg-core launch [--write [<пункт>…]]` — каркас контура проекта:
 * без флага печатает план (что будет создано, что есть, что у проекта
 * по-своему, какие строки вписать) и ничего не пишет; `--write` создаёт
 * недостающие листы — все или названных пунктов; существующий файл не
 * меняется. Ошибка ввода — `usage: true` (код 2), отказ настройки или
 * каталога — код 1.
 * @see src/cli/main-launch.test.ts
 */
export class LaunchCommand {
  /** Строка плана: как записать */
  static readonly write = 'Запись: dmg-core launch --write [<пункт>…]';

  /** Последняя строка плана, в котором есть и существующее, и создаваемое */
  static readonly reminder =
    'Перед записью: то, что у проекта лежит в другом месте, объяви в launch.own (секция launch настройки) — иначе рядом появится заготовка';

  constructor(private readonly root: string) {}

  async run(argv: readonly string[]): Promise<DocsResult> {
    try {
      const config = await ProjectConfig.read(this.root);
      const catalog = new LaunchCatalog({
        name: this.name(),
        owned: [LAUNCH_TEMPLATES],
        own: config?.launch?.own,
      });
      const args = LaunchCommand.parse(argv, catalog.items());
      const plan = new LaunchPlan(catalog, this.project()).build(args.items);
      if (args.write) {
        applyPlan(
          {
            files: plan.files.map(({ path, content }) => ({
              path: join(this.root, path),
              content,
            })),
            edits: [],
          },
          { write: true },
        );
      }
      const head = `Каркас контура: ${catalog.name}, код серий ${catalog.code}`;
      return {
        ok: true,
        messages: [
          head,
          ...LaunchCommand.groups(plan, args.write),
          ...(args.write ? [] : LaunchCommand.tail(plan, catalog.items())),
        ],
      };
    } catch (error) {
      if (error instanceof LaunchArgsError) {
        return { ok: false, usage: true, messages: [error.message] };
      }
      if (
        error instanceof ProjectConfigError ||
        error instanceof LaunchCatalogError
      ) {
        return { ok: false, messages: [error.message] };
      }
      throw error;
    }
  }

  /** Непустые группы: заголовок и строки с отступом */
  private static groups(plan: LaunchPlanResult, written: boolean): string[] {
    const groups: [string, readonly string[]][] = [
      [written ? 'Создан:' : 'Будет создан:', plan.create],
      ['Есть — не тронут:', plan.exists],
      ['По-своему:', plan.own],
      ['Впиши:', [...plan.inserts, ...plan.settings]],
    ];
    return groups.flatMap(([title, lines]) =>
      lines.length === 0 ? [] : [title, ...lines.map((line) => `  ${line}`)],
    );
  }

  /**
   * Хвост плана без записи — только когда есть что создавать: пункты, строка
   * записи и, если часть листов уже есть, напоминание о своём.
   */
  private static tail(
    plan: LaunchPlanResult,
    items: readonly string[],
  ): string[] {
    if (plan.create.length === 0) return [];
    return [
      `Пункты: ${items.join(', ')}`,
      LaunchCommand.write,
      ...(plan.exists.length > 0 ? [LaunchCommand.reminder] : []),
    ];
  }

  /** `--write` и пункты после него; пункт — из каталога */
  private static parse(
    argv: readonly string[],
    known: readonly string[],
  ): LaunchArgs {
    let write = false;
    const items: string[] = [];
    for (const arg of argv) {
      if (arg === '--write') {
        write = true;
      } else if (arg.startsWith('-')) {
        throw new LaunchArgsError(`launch: неизвестный флаг ${arg}`);
      } else if (!write) {
        throw new LaunchArgsError(
          `launch: пункт называется после --write: dmg-core launch --write ${arg}`,
        );
      } else if (!known.includes(arg)) {
        throw new LaunchArgsError(
          `launch: неизвестный пункт ${arg}; пункты: ${known.join(', ')}`,
        );
      } else {
        items.push(arg);
      }
    }
    return items.length === 0 ? { write } : { write, items };
  }

  /** Состояние проекта: файлы от корня и входы графа `scripts/*.graph.ts` */
  private project(): LaunchProject {
    const graphs = [
      ...new Bun.Glob('scripts/*.graph.ts').scanSync({ cwd: this.root }),
    ].sort();
    return { read: (path) => this.read(path), graphs };
  }

  /** Текст файла от корня проекта; нет файла или это каталог — undefined */
  private read(path: string): string | undefined {
    try {
      return readFileSync(join(this.root, path), 'utf8');
    } catch {
      return undefined;
    }
  }

  /** Имя проекта — `name` корневого `package.json`; нет — имя каталога */
  private name(): string {
    try {
      const data: unknown = JSON.parse(this.read('package.json') ?? '');
      if (typeof data === 'object' && data !== null && 'name' in data) {
        if (typeof data.name === 'string' && data.name !== '') return data.name;
      }
    } catch {
      // Битый package.json имени не даёт — берётся имя каталога.
    }
    return basename(resolve(this.root));
  }
}
