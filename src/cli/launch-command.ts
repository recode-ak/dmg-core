import { basename, join, resolve } from 'node:path';
import { applyPlan } from '../gen/apply';
import type { LaunchPart } from '../gen/launch-provider.types';
import { ProjectConfig, ProjectConfigError } from '../gen/project-config';
import { DocsCommand } from './docs-command';
import type { DocsResult } from './docs-command.types';
import {
  type LaunchCatalog,
  LaunchCatalogError,
} from './launch/launch-catalog';
import { LaunchFiles } from './launch/launch-files';
import { LaunchPlan } from './launch/launch-plan';
import type {
  LaunchFile,
  LaunchPlanResult,
  LaunchProject,
} from './launch/launch-plan.types';
import { LaunchReadiness } from './launch/launch-readiness';
import type { LaunchReadinessGroups } from './launch/launch-readiness.types';
import { LaunchSources } from './launch/launch-sources';
import { LAUNCH_PARTS } from './launch/launch-steps';
import { LAUNCH_TEMPLATES } from './launch/launch-templates';
import { ProviderError } from './provider-package';

/** Разобранные аргументы `launch`; `items` нет — все пункты; `part` нет — обе части */
type LaunchArgs = {
  readonly write: boolean;
  readonly check: boolean;
  readonly part?: LaunchPart;
  readonly items?: readonly string[];
};

/** Итог части в заголовке: проект готов или нет, продукт описан или нет */
const DONE: Readonly<Record<LaunchPart, readonly [string, string]>> = {
  project: ['готов', 'не готов'],
  product: ['описан', 'не описан'],
};

/** Заголовок части в отчёте обеих частей */
const TITLE: Readonly<Record<LaunchPart, string>> = {
  project: 'Проект',
  product: 'Продукт',
};

/** Ошибка ввода `launch`: сообщение — пользователю, код 2 */
class LaunchArgsError extends Error {}

/** Отказ записи `launch --write`: сообщение — пользователю, код 1 */
class LaunchWriteError extends Error {}

/** Файлы, по которым каталог запуска узнаётся как проект */
const PROJECT_FILES = ['package.json', ProjectConfig.file];

/**
 * Команда `dmg-core launch [--check [project|product] | --write [<пункт>…]]`
 * — каркас контура проекта по каталогу `LaunchSources` (листы ядра и
 * поставщиков `providers`): без флага — план, `--write` создаёт недостающие
 * листы (существующий файл не меняется), `--check` — отчёт готовности по
 * частям в stdout, с частью — одной части. Ошибка ввода —
 * `usage: true` (код 2); «не готов», отказ настройки, поставщика, каталога
 * или записи — код 1.
 * @see src/cli/main-launch.test.ts
 * @see docs/reference/launch.md
 */
export class LaunchCommand {
  /** Строка плана: как записать */
  static readonly write = 'Запись: dmg-core launch --write [<пункт>…]';

  /** Последняя строка плана, в котором есть и существующее, и создаваемое */
  static readonly reminder =
    'Перед записью: то, что у проекта лежит в другом месте, объяви в launch.own (секция launch настройки) — иначе рядом появится заготовка';

  private readonly files: LaunchFiles;

  /** `coreRoot` — корень пакета самого CLI: реестры ядра для проверки документов */
  constructor(
    private readonly root: string,
    private readonly coreRoot: string,
  ) {
    this.files = new LaunchFiles(root);
  }

  async run(argv: readonly string[]): Promise<DocsResult> {
    try {
      const args = LaunchCommand.parse(argv);
      const config = await ProjectConfig.read(this.root);
      const catalog = await new LaunchSources(this.root).catalog({
        name: this.name(),
        providers: config?.providers ?? [],
        own: config?.launch?.own,
      });
      LaunchCommand.known(args, catalog.items());
      const project = this.files.project();
      if (args.check) return await this.check(catalog, project, args.part);
      const plan = new LaunchPlan(catalog, project).build(args.items);
      if (args.write) this.record(plan.files);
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
        error instanceof ProviderError ||
        error instanceof LaunchCatalogError ||
        error instanceof LaunchWriteError
      ) {
        return { ok: false, messages: [error.message] };
      }
      throw error;
    }
  }

  /**
   * Отчёт готовности: без части — заголовок с итогами обеих частей и блок на
   * часть, с частью — её заголовок и три группы; пустая группа — «нет». Код 0
   * — запрошенные части готовы. Проверку документов делает `DocsCommand` —
   * та же, что у `docs --check`.
   */
  private async check(
    catalog: LaunchCatalog,
    project: LaunchProject,
    part?: LaunchPart,
  ): Promise<DocsResult> {
    const { tree, violations } = await new DocsCommand(
      this.root,
      this.coreRoot,
    ).inspect();
    const result = new LaunchReadiness({
      catalog,
      project,
      docs: tree.docs,
      violations,
    }).check();
    const status = (of: LaunchPart, sep: string) => {
      const { missing } = result[of];
      const [done, not] = DONE[of];
      return missing.length === 0
        ? done
        : `${not}${sep}не хватает ${missing.length}`;
    };
    if (part !== undefined) {
      return {
        ok: result[part].missing.length === 0,
        messages: [],
        out: [
          `launch --check ${part}: ${status(part, ' — ')}`,
          ...LaunchCommand.groups3(result[part], ''),
        ],
      };
    }
    const ready = LAUNCH_PARTS.every((of) => result[of].missing.length === 0);
    const head = ready
      ? 'launch --check: готов'
      : `launch --check: не готов — ${LAUNCH_PARTS.map((of) => `${TITLE[of].toLowerCase()}: ${status(of, ', ')}`).join('; ')}`;
    return {
      ok: ready,
      messages: [],
      out: [
        head,
        ...LAUNCH_PARTS.flatMap((of) => [
          `${TITLE[of]}: ${status(of, ' — ')}`,
          ...LaunchCommand.groups3(result[of], '  '),
        ]),
      ],
    };
  }

  /** Три группы части с отступом `pad`; строки группы — ещё на два пробела глубже */
  private static groups3(groups: LaunchReadinessGroups, pad: string): string[] {
    const named: [string, readonly string[]][] = [
      ['Не хватает', groups.missing],
      ['Позже', groups.later],
      ['По-своему', groups.own],
    ];
    return named.flatMap(([title, lines]) =>
      lines.length === 0
        ? [`${pad}${title}: нет`]
        : [`${pad}${title}:`, ...lines.map((line) => `${pad}  ${line}`)],
    );
  }

  /**
   * Запись создаваемых файлов по одному, без перезаписи. Каталог запуска — не
   * проект или сбой посреди — `LaunchWriteError`: сколько записано и причина;
   * повтор после починки допишет остальное, созданное не тронет.
   */
  private record(files: readonly LaunchFile[]): void {
    if (!PROJECT_FILES.some((path) => this.files.read(path) !== undefined)) {
      throw new LaunchWriteError(
        `launch --write: не проект — в каталоге запуска нет ни ${PROJECT_FILES.join(', ни ')}`,
      );
    }
    let written = 0;
    for (const { path, content } of files) {
      try {
        applyPlan(
          { files: [{ path: join(this.root, path), content }], edits: [] },
          { write: true },
        );
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new LaunchWriteError(
          `launch --write: записано ${written} из ${files.length}: ${reason} — исправь и повтори, созданное не тронется`,
        );
      }
      written++;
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

  /**
   * `--check` либо `--write` и пункты после него. Разбор — до настройки и
   * поставщиков: ошибка ввода не прячется за их отказом; имена пунктов
   * сверяет `known`, когда каталог собран.
   */
  private static parse(argv: readonly string[]): LaunchArgs {
    let write = false;
    let check = false;
    let part: LaunchPart | undefined;
    const items: string[] = [];
    for (const [index, arg] of argv.entries()) {
      if (arg === '--write') {
        write = true;
      } else if (arg === '--check') {
        check = true;
      } else if (arg.startsWith('-')) {
        throw new LaunchArgsError(`launch: неизвестный флаг ${arg}`);
      } else if (write) {
        items.push(arg);
      } else if (check && argv[index - 1] === '--check') {
        part = LaunchCommand.part(arg);
      } else if (check && part !== undefined && LaunchCommand.isPart(arg)) {
        throw new LaunchArgsError(
          'launch: проверяется одна часть: dmg-core launch --check [project|product]',
        );
      } else {
        throw new LaunchArgsError(LaunchCommand.misplaced(arg));
      }
    }
    if (check && write) {
      throw new LaunchArgsError(
        'launch: --check и --write вместе не идут — проверка ничего не пишет',
      );
    }
    return {
      write,
      check,
      ...(part === undefined ? {} : { part }),
      ...(items.length === 0 ? {} : { items }),
    };
  }

  private static isPart(arg: string): arg is LaunchPart {
    return (LAUNCH_PARTS as readonly string[]).includes(arg);
  }

  /** Часть проверки после `--check`: только `project` или `product` */
  private static part(arg: string): LaunchPart {
    if (LaunchCommand.isPart(arg)) return arg;
    throw new LaunchArgsError(
      `launch: часть проверки — project или product: ${arg}`,
    );
  }

  /**
   * Слово не на своём месте: часть — после `--check`, пункт — после
   * `--write`; слово — и часть, и пункт ядра — подсказка о том и другом.
   */
  private static misplaced(arg: string): string {
    const asPart = `часть проверки — после --check: dmg-core launch --check ${arg}`;
    const asItem = `dmg-core launch --write ${arg}`;
    if (!LaunchCommand.isPart(arg)) {
      return `launch: пункт называется после --write: ${asItem}`;
    }
    return LAUNCH_TEMPLATES.sheets.some(({ item }) => item === arg)
      ? `launch: ${asPart}; пункт — после --write: ${asItem}`
      : `launch: ${asPart}`;
  }

  /** Названные пункты — из каталога `items` */
  private static known(args: LaunchArgs, items: readonly string[]): void {
    const unknown = args.items?.find((item) => !items.includes(item));
    if (unknown !== undefined) {
      throw new LaunchArgsError(
        `launch: неизвестный пункт ${unknown}; пункты: ${items.join(', ')}`,
      );
    }
  }

  /** Имя проекта — `name` корневого `package.json`; нет — имя каталога */
  private name(): string {
    try {
      const data: unknown = JSON.parse(this.files.read('package.json') ?? '');
      if (typeof data === 'object' && data !== null && 'name' in data) {
        if (typeof data.name === 'string' && data.name !== '') return data.name;
      }
    } catch {
      // Битый package.json имени не даёт — берётся имя каталога.
    }
    return basename(resolve(this.root));
  }
}
