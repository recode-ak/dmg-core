import { join, relative, resolve, sep } from 'node:path';
import { GenLayout } from '../gen/layout';
import { ProjectConfig, ProjectConfigError } from '../gen/project-config';
import { DefIndex } from '../graph/def-index';
import { DocsGenError } from '../graph/docs/docs-gen-error';
import type { DocsFile } from '../graph/docs/graph-docs.types';
import { StateDocs } from '../graph/docs/state-docs';
import { DomainIds } from '../graph/domain/domain-ids';
import type { GraphApp } from '../graph/domain/graph-app.types';
import { GraphError } from '../graph/graph-error';
import { AppLoadError, AppLoader } from './app-loader';
import type { GeneratedDiff } from './docs/docs.types';
import { DocsSettings } from './docs/docs-settings';
import { GeneratedTree } from './docs/generated-tree';
import type { DocsResult } from './docs-command.types';

/** Разобранные аргументы `docs gen`. */
type DocsGenArgs = { readonly file: string; readonly check: boolean };

/** Ошибка ввода `docs gen`: сообщение — пользователю, код 2. */
class DocsGenArgsError extends Error {}

/** Отказ `docs gen` по состоянию проекта: сообщение — пользователю, код 1. */
class DocsGenStateError extends Error {}

/**
 * Команда `dmg-core docs gen <файл> [--check]` (D-121): дерево состояния из
 * графа приложения — в единственный каталог `docs.generated`. Без `--check`
 * пишет изменившиеся файлы и удаляет устаревшие с маркером; с `--check`
 * только сверяет. Ошибка ввода — `usage: true` (код 2), отказ — код 1.
 * @see src/cli/main-docs-gen.test.ts
 */
export class DocsGenCommand {
  constructor(private readonly root: string) {}

  async run(argv: readonly string[]): Promise<DocsResult> {
    try {
      const args = DocsGenCommand.parse(argv);
      const { config, dir } = DocsGenCommand.place(
        await ProjectConfig.read(this.root),
      );
      const app = await new AppLoader(this.root, 'docs gen').load(args.file);
      const sources = await this.sources(app, config);
      const files = new StateDocs(app, (node) => sources.get(node.id)).files();
      const tree = new GeneratedTree(this.root, dir);
      const diffs = await tree.diff(files);
      if (args.check) return DocsGenCommand.check(dir, files, diffs, args.file);
      return await DocsGenCommand.write(tree, dir, files, diffs);
    } catch (error) {
      if (error instanceof DocsGenArgsError) {
        return { ok: false, usage: true, messages: [error.message] };
      }
      if (error instanceof AppLoadError || error instanceof DocsGenStateError) {
        return { ok: false, messages: [error.message] };
      }
      if (
        error instanceof ProjectConfigError ||
        error instanceof GraphError ||
        error instanceof DocsGenError
      ) {
        return { ok: false, messages: [`docs gen: ${error.message}`] };
      }
      throw error;
    }
  }

  /** Запись — только если по путям страниц нет чужих файлов: иначе ничего. */
  private static async write(
    tree: GeneratedTree,
    dir: string,
    files: readonly DocsFile[],
    diffs: readonly GeneratedDiff[],
  ): Promise<DocsResult> {
    const foreign = diffs.filter((diff) => diff.kind === 'чужой файл');
    if (foreign.length > 0) {
      return {
        ok: false,
        messages: [
          ...foreign.map(({ kind, path }) => `${kind}: ${dir}${path}`),
          `docs gen: по путям страниц лежат файлы без маркера — убери или перенеси их; ничего не записано`,
        ],
      };
    }
    const { written, removed } = await tree.write(files, diffs);
    return {
      ok: true,
      messages: [
        `docs gen: ${dir} — файлов ${files.length}, записано ${written}, удалено ${removed}`,
      ],
    };
  }

  /** Сверка без записи: расхождения по пути и итог с командой пересборки. */
  private static check(
    dir: string,
    files: readonly DocsFile[],
    diffs: readonly GeneratedDiff[],
    file: string,
  ): DocsResult {
    if (diffs.length === 0) {
      return {
        ok: true,
        messages: [
          `docs gen --check: расхождений нет (файлов — ${files.length})`,
        ],
      };
    }
    return {
      ok: false,
      messages: [
        ...diffs.map(({ kind, path }) => `${kind}: ${dir}${path}`),
        `docs gen --check: расхождений — ${diffs.length}; пересобери: dmg-core docs gen ${file}`,
      ],
    };
  }

  private static parse(argv: readonly string[]): DocsGenArgs {
    let file: string | undefined;
    let check = false;
    for (const arg of argv) {
      if (arg === '--check') {
        if (check) throw new DocsGenArgsError('docs gen: повтор --check');
        check = true;
      } else if (arg.startsWith('-')) {
        throw new DocsGenArgsError(`docs gen: неизвестный флаг ${arg}`);
      } else if (file !== undefined) {
        throw new DocsGenArgsError(`docs gen: лишний аргумент ${arg}`);
      } else {
        file = arg;
      }
    }
    if (file === undefined) {
      throw new DocsGenArgsError('docs gen: не указан файл приложения');
    }
    return { file, check };
  }

  // Второе место (`docs:llm`) выберет флаг, когда появится второй генератор:
  // сейчас каталог должен быть один. Нет конфига — нет и каталога.
  private static place(config: ProjectConfig | undefined): {
    readonly config: ProjectConfig;
    readonly dir: string;
  } {
    const dirs = DocsSettings.of(config?.docs).generatedDirs;
    const [dir] = dirs;
    if (config !== undefined && dirs.length === 1 && dir !== undefined) {
      return { config, dir };
    }
    const where = `docs.generated в ${ProjectConfig.file}`;
    if (dirs.length === 0) {
      throw new DocsGenStateError(
        `docs gen: в ${where} нет каталога (запись с / на конце) — добавь "docs": { "generated": ["docs/state/"] }`,
      );
    }
    throw new DocsGenStateError(
      `docs gen: в ${where} каталогов ${dirs.length} (${dirs.join(', ')}) — docs gen пишет ровно в один`,
    );
  }

  /**
   * Исходники Def модулей по раскладке `gen`: `<domainDir>/<m>.module.ts` от
   * корня проекта, только существующие. Ключ — `id` узла модуля.
   */
  private async sources(
    app: GraphApp,
    config: ProjectConfig,
  ): Promise<ReadonlyMap<string, string>> {
    const layout = GenLayout.from(config, '.');
    const ids = new DomainIds(app.def);
    const found = new Map<string, string>();
    for (const module of DefIndex.from(app.def.modules).modules) {
      const path = join(
        layout.domainDir(module.name),
        `${module.name}.module.ts`,
      );
      const full = resolve(this.root, path);
      if (!(await Bun.file(full).exists())) continue;
      found.set(
        ids.module(module),
        relative(this.root, full).split(sep).join('/'),
      );
    }
    return found;
  }
}
