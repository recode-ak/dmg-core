import { basename, join, resolve } from 'node:path';
import { applyPlan } from '../gen/apply';
import { ProjectConfig, ProjectConfigError } from '../gen/project-config';
import { MarkdownDoc } from './docs/markdown-doc';
import { NearestBase } from './docs/nearest-base';
import { DocsCommand } from './docs-command';
import type { DocsResult } from './docs-command.types';
import { LaunchCatalog, LaunchCatalogError } from './launch/launch-catalog';
import type { LaunchBase, LaunchOwned } from './launch/launch-catalog.types';
import { LaunchFiles } from './launch/launch-files';
import { LaunchPlan } from './launch/launch-plan';
import type {
  LaunchFile,
  LaunchPlanResult,
  LaunchProject,
} from './launch/launch-plan.types';
import { LaunchReadiness } from './launch/launch-readiness';
import { LAUNCH_STEPS, LAUNCH_TEMPLATES } from './launch/launch-templates';
import { ProviderError, ProviderPackage } from './provider-package';

/** Разобранные аргументы `launch`; `items` нет — все пункты */
type LaunchArgs = {
  readonly write: boolean;
  readonly check: boolean;
  readonly items?: readonly string[];
};

/** Ошибка ввода `launch`: сообщение — пользователю, код 2 */
class LaunchArgsError extends Error {}

/** Отказ записи `launch --write`: сообщение — пользователю, код 1 */
class LaunchWriteError extends Error {}

/** Файлы, по которым каталог запуска узнаётся как проект */
const PROJECT_FILES = ['package.json', ProjectConfig.file];

/**
 * Команда `dmg-core launch [--check | --write [<пункт>…]]` — каркас контура
 * проекта по листам ядра и поставщиков `providers`: без флага — план, `--write`
 * создаёт недостающие листы (существующий файл не меняется), `--check` —
 * отчёт готовности в stdout. Ошибка ввода — `usage: true` (код 2); «не
 * готов», отказ настройки, поставщика, каталога или записи — код 1.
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
      const providers = config?.providers ?? [];
      const catalog = new LaunchCatalog({
        name: this.name(),
        owned: [LAUNCH_TEMPLATES, ...(await this.provided(providers))],
        own: config?.launch?.own,
        base: this.base(providers),
      });
      LaunchCommand.known(args, catalog.items());
      const project = this.files.project();
      if (args.check) return await this.check(catalog, project);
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

  /** Листы поставщиков в порядке `providers`: их входы импортируются, данные экспорта — без исполнения */
  private async provided(providers: readonly string[]): Promise<LaunchOwned[]> {
    const owned: LaunchOwned[] = [];
    for (const name of providers) {
      const provider = await ProviderPackage.find(name, this.root);
      owned.push({ owner: name, sheets: await provider.sheets() });
    }
    return owned;
  }

  /**
   * Пакет ближайшей основы листа — правило DOC-10 (`NearestBase`) по файлам
   * `node_modules` проекта; верхних несколько — первый по `providers`, листа
   * нет ни у кого — ядро.
   */
  private base(providers: readonly string[]): LaunchBase {
    const nearest = new NearestBase({
      docs: [],
      providers,
      exists: (path) => this.files.read(path) !== undefined,
      read: (path) => {
        const text = this.files.read(path);
        return text === undefined ? undefined : new MarkdownDoc(path, text);
      },
    });
    return (path) => nearest.bases(path)[0] ?? LaunchCatalog.core;
  }

  /**
   * Отчёт готовности: заголовок и три группы, пустая — «нет». Проверку
   * документов делает `DocsCommand` — та же, что у `docs --check`.
   */
  private async check(
    catalog: LaunchCatalog,
    project: LaunchProject,
  ): Promise<DocsResult> {
    const { tree, violations } = await new DocsCommand(
      this.root,
      this.coreRoot,
    ).inspect();
    const { missing, later, own } = new LaunchReadiness({
      catalog,
      project,
      docs: tree.docs,
      violations,
      steps: LAUNCH_STEPS,
    }).check();
    const ready = missing.length === 0;
    const groups: [string, readonly string[]][] = [
      ['Не хватает', missing],
      ['Позже', later],
      ['По-своему', own],
    ];
    return {
      ok: ready,
      messages: [],
      out: [
        ready
          ? 'launch --check: готов'
          : `launch --check: не готов — не хватает ${missing.length}`,
        ...groups.flatMap(([title, lines]) =>
          lines.length === 0
            ? [`${title}: нет`]
            : [`${title}:`, ...lines.map((line) => `  ${line}`)],
        ),
      ],
    };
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
    const items: string[] = [];
    for (const arg of argv) {
      if (arg === '--write') {
        write = true;
      } else if (arg === '--check') {
        check = true;
      } else if (arg.startsWith('-')) {
        throw new LaunchArgsError(`launch: неизвестный флаг ${arg}`);
      } else if (!write) {
        throw new LaunchArgsError(
          `launch: пункт называется после --write: dmg-core launch --write ${arg}`,
        );
      } else {
        items.push(arg);
      }
    }
    if (check && write) {
      throw new LaunchArgsError(
        'launch: --check и --write вместе не идут — проверка ничего не пишет',
      );
    }
    return items.length === 0 ? { write, check } : { write, check, items };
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
