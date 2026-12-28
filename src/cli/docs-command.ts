import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { ProjectConfig, ProjectConfigError } from '../gen/project-config';
import { BaseCopies } from './docs/base-copies';
import { DocIds } from './docs/doc-ids';
import type { DocRegistries } from './docs/doc-registries';
import { DocSources } from './docs/doc-sources';
import type {
  DocResolution,
  DocsTreeRead,
  OwnPackage,
} from './docs/docs.types';
import { DocsChecker } from './docs/docs-checker';
import { DocsLibrary } from './docs/docs-library';
import { DocsSettings } from './docs/docs-settings';
import { DocsTree } from './docs/docs-tree';
import { IdGrammar } from './docs/id-grammar';
import { MarkdownDoc } from './docs/markdown-doc';
import { NearestBase } from './docs/nearest-base';
import { PackagePaths } from './docs/package-paths';
import { PhaseHandover } from './docs/phase-handover';
import { ProjectEntry } from './docs/project-entry';
import { SheetHeader } from './docs/sheet-header';
import { ShippedLinks } from './docs/shipped-links';
import { WorkIndex } from './docs/work-index';
import type { DocsInspection, DocsResult } from './docs-command.types';
import { DocsGenCommand } from './docs-gen-command';
import { ProviderError } from './provider-package';

/** Ошибка ввода `docs`: сообщение — пользователю, код 2. */
class DocsArgsError extends Error {}

/** Причина, по которой `show` не выдаёт запись, — по итогу разрешения ID */
const REASONS: Readonly<
  Record<Exclude<DocResolution['status'], 'record'>, string>
> = {
  missing: 'нет записи в реестре серии',
  closed:
    'закрыта: номер не больше «Последнего выданного ID», запись удалена из реестра',
  archive: 'в архиве серии: запись у проекта-источника',
  undeclared: 'серия не объявлена ни в одном реестре',
};

/** Дерево проекта и источники реестров: проект, ядро, поставщики */
type Loaded = {
  readonly settings: DocsSettings;
  readonly docsTree: DocsTree;
  readonly tree: DocsTreeRead;
  readonly registries: DocRegistries;
  /** Поставщики `providers` из `.dmg/config.json` */
  readonly providers: readonly string[];
};

/**
 * Команда `dmg-core docs`, ветка `gen` — по D-121. `--check` — проверка
 * дерева документации проекта от входов `docs.entries` с реестрами и ID
 * (`docs-format.md` § 12); `show` — записи реестров по ID из проекта, ядра и
 * поставщиков (§ 6); `gen` — дерево состояния из графа (`DocsGenCommand`).
 * Корень — каталог запуска, `coreRoot` — корень пакета самого CLI; нет конфига —
 * вход `llms.txt`. Нарушения и ненайденные ID — `ok: false`; ошибка ввода —
 * `usage: true`; отказ конфига или поставщика — сообщение без стека.
 * @see src/cli/docs-command.test.ts
 * @see src/cli/main-docs.test.ts
 */
export class DocsCommand {
  constructor(
    private readonly root: string,
    private readonly coreRoot: string,
  ) {}

  async run(argv: readonly string[]): Promise<DocsResult> {
    try {
      if (argv[0] === 'gen') {
        return await new DocsGenCommand(this.root).run(argv.slice(1));
      }
      return argv[0] === 'show'
        ? await this.show(argv.slice(1))
        : await this.check(argv);
    } catch (error) {
      if (error instanceof DocsArgsError) {
        return { ok: false, usage: true, messages: [error.message] };
      }
      if (
        error instanceof ProjectConfigError ||
        error instanceof ProviderError
      ) {
        return { ok: false, messages: [error.message] };
      }
      throw error;
    }
  }

  private async check(argv: readonly string[]): Promise<DocsResult> {
    this.parseCheck(argv);
    const { tree, violations, orphans } = await this.inspect();
    const warnings = orphans.map(
      (path) =>
        `warn: DOC-05: ${path} — вне дерева документации: сошлись из оглавления или добавь в docs.exempt с причиной`,
    );
    if (violations.length === 0) {
      return {
        ok: true,
        messages: [
          ...warnings,
          `docs --check: нарушений нет (документов — ${tree.docs.length})`,
        ],
      };
    }
    return {
      ok: false,
      messages: [
        ...violations.map((violation) => violation.format()),
        ...warnings,
        `docs --check: нарушений — ${violations.length}`,
      ],
    };
  }

  /**
   * Проверка документов проекта данными: дерево от входов, нарушения и
   * листы вне дерева. Отказ конфига или поставщика — исключением
   * (`ProjectConfigError`, `ProviderError`).
   */
  async inspect(): Promise<DocsInspection> {
    const { settings, docsTree, tree, registries, providers } =
      await this.load();
    const sources = await new DocSources(this.root, settings).read();
    const own = this.ownPackage();
    const violations = new DocsChecker(settings).check(tree, [
      registries,
      new DocIds(registries, tree.docs, sources),
      new BaseCopies(tree.docs, (path) => this.readDoc(tree, path)),
      new NearestBase({
        docs: tree.docs,
        providers,
        exists: tree.exists,
        read: (path) => this.readDoc(tree, path),
      }),
      new PackagePaths(tree.docs, tree.exists, own.name),
      new ShippedLinks(
        tree.docs,
        tree.exists,
        own.files ? ShippedLinks.pack(this.root) : undefined,
      ),
      WorkIndex.read(this.root, tree, (path) => this.readDoc(tree, path)),
      PhaseHandover.read(this.root, (path) => this.readDoc(tree, path)),
      new ProjectEntry({
        agents: this.readDoc(tree, ProjectEntry.file),
        core: own.name === 'dmg-core',
        exists: tree.exists,
      }),
      new SheetHeader(tree.docs, settings),
    ]);
    return { tree, violations, orphans: await docsTree.orphans(tree) };
  }

  /** Документ по пути от корня: из дерева, из прочитанных целей или с диска */
  private readDoc(tree: DocsTreeRead, path: string): MarkdownDoc | undefined {
    const known =
      tree.docs.find((doc) => doc.path === path) ?? tree.targets.get(path);
    if (known) return known;
    const normal = posix.normalize(path);
    if (normal.startsWith('..') || posix.isAbsolute(normal)) return undefined;
    const full = join(this.root, normal);
    if (!normal.endsWith('.md') || !existsSync(full)) return undefined;
    try {
      return new MarkdownDoc(path, readFileSync(full, 'utf8'));
    } catch {
      return undefined;
    }
  }

  /** Корневой `package.json`; нет или не разбирается — без имени и `files` */
  private ownPackage(): OwnPackage {
    try {
      const data: unknown = JSON.parse(
        readFileSync(join(this.root, 'package.json'), 'utf8'),
      );
      if (typeof data !== 'object' || data === null) {
        return { name: undefined, files: false };
      }
      const name = 'name' in data ? data.name : undefined;
      return {
        name: typeof name === 'string' ? name : undefined,
        files: 'files' in data,
      };
    } catch {
      return { name: undefined, files: false };
    }
  }

  /**
   * Записи по ID в порядке аргументов: строка источника `<ID> — <источник>,
   * <путь>:<строка>` и текст записи, записи — через пустую строку; с
   * `--titles` — по строке на запись. Ненайденные — причиной в `messages`.
   */
  private async show(argv: readonly string[]): Promise<DocsResult> {
    const { ids, titles } = this.parseShow(argv);
    const { registries } = await this.load();
    const blocks: string[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const found = registries.find(id);
      const parsed = IdGrammar.parse(id);
      if (found.length === 0 && parsed) {
        const { status } = registries.resolve(parsed.prefix, parsed.number);
        if (status !== 'record') missing.push(`${id}: ${REASONS[status]}`);
      }
      for (const { source, record } of found) {
        const head = `${record.id} — ${source.name}, ${registries.pathOf(source, record.path)}:${record.line}`;
        blocks.push(
          titles ? `${head} — ${record.title}` : `${head}\n${record.text}`,
        );
      }
    }
    const out = titles
      ? blocks
      : blocks.flatMap((block, i) => (i === 0 ? [block] : ['', block]));
    return { ok: missing.length === 0, messages: missing, out };
  }

  /** Конфиг, дерево проекта и реестры всех источников */
  private async load(): Promise<Loaded> {
    const config = await ProjectConfig.read(this.root);
    const settings = DocsSettings.of(config?.docs);
    const docsTree = new DocsTree(this.root, settings);
    const tree = await docsTree.read();
    const providers = config?.providers ?? [];
    const registries = await DocsLibrary.load({
      root: this.root,
      coreRoot: this.coreRoot,
      providers,
      project: tree.docs,
    });
    return { settings, docsTree, tree, registries, providers };
  }

  /** Ровно один аргумент — `--check` */
  private parseCheck(argv: readonly string[]): void {
    for (const arg of argv) {
      if (arg === '--check') continue;
      throw new DocsArgsError(
        arg.startsWith('-')
          ? `docs: неизвестный флаг ${arg}`
          : `docs: лишний аргумент ${arg}`,
      );
    }
    if (argv.length !== 1) {
      throw new DocsArgsError(
        argv.length === 0 ? 'docs: нужен флаг --check' : 'docs: повтор --check',
      );
    }
  }

  /** ID и флаг `--titles` в любом месте; хотя бы один ID */
  private parseShow(argv: readonly string[]): {
    readonly ids: readonly string[];
    readonly titles: boolean;
  } {
    const ids: string[] = [];
    let titles = false;
    for (const arg of argv) {
      if (arg === '--titles') {
        titles = true;
      } else if (arg.startsWith('-')) {
        throw new DocsArgsError(`docs show: неизвестный флаг ${arg}`);
      } else if (!IdGrammar.isId(arg)) {
        throw new DocsArgsError(
          `docs show: «${arg}» — не ID (нужен вид P-N, например D-114)`,
        );
      } else {
        ids.push(arg);
      }
    }
    if (ids.length === 0) {
      throw new DocsArgsError('docs show: нужен хотя бы один ID');
    }
    return { ids, titles };
  }
}
