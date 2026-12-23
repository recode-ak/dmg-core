import { GenLayout } from '../gen/layout';
import { ProjectConfig, ProjectConfigError } from '../gen/project-config';
import type { CodeCoverage } from '../graph/docs/code-paths.types';
import { DocsGenError } from '../graph/docs/docs-gen-error';
import type { DocsFile } from '../graph/docs/graph-docs.types';
import { StateDocs } from '../graph/docs/state-docs';
import { GraphError } from '../graph/graph-error';
import { AppFile, AppFileError } from './app-file';
import { AppLoadError, AppLoader } from './app-loader';
import { CodeScan } from './docs/code-scan';
import type { GeneratedDiff } from './docs/docs.types';
import { DocsSettings } from './docs/docs-settings';
import { GeneratedTree } from './docs/generated-tree';
import type { DocsResult } from './docs-command.types';

/** Разобранные аргументы `docs gen`; `file` нет — берётся `graph.app`. */
type DocsGenArgs = { readonly file?: string; readonly check: boolean };

/** Подсказка к красной сверке: правка в Def, которой на странице не видно */
const REPRINTED =
  'Сменился отпечаток — изменились вложенные поля: сверь правку Def, потом пересобери';

/** Ошибка ввода `docs gen`: сообщение — пользователю, код 2. */
class DocsGenArgsError extends Error {}

/** Отказ `docs gen` по состоянию проекта: сообщение — пользователю, код 1. */
class DocsGenStateError extends Error {}

/**
 * Команда `dmg-core docs gen [<файл>] [--check]` (D-121): дерево состояния из
 * графа приложения (без аргумента — `graph.app`) — в единственный каталог
 * `docs.generated`. Без `--check` пишет изменившиеся и удаляет устаревшие
 * файлы с маркером, с `--check` — сверяет; пути к коду — по раскладке `gen`.
 * Ошибка ввода — `usage: true` (код 2), отказ — код 1.
 * @see src/cli/main-docs-gen.test.ts
 */
export class DocsGenCommand {
  constructor(private readonly root: string) {}

  async run(argv: readonly string[]): Promise<DocsResult> {
    try {
      const args = DocsGenCommand.parse(argv);
      const read = await ProjectConfig.read(this.root);
      // Файл — до каталога: без файла код 2, а не отказ по `docs.generated`.
      const file = new AppFile('docs gen').pick(args.file, read);
      const { config, dir } = DocsGenCommand.place(read);
      const app = await new AppLoader(this.root, 'docs gen').load(file);
      const code = await new CodeScan(this.root).read(
        GenLayout.from(config, '.'),
      );
      const docs = new StateDocs(app, code);
      const files = docs.files();
      const tree = new GeneratedTree(this.root, dir);
      const diffs = await tree.diff(files);
      const result = args.check
        ? DocsGenCommand.check(dir, files, diffs, args.file)
        : await DocsGenCommand.write(tree, dir, files, diffs);
      return DocsGenCommand.withCoverage(result, docs.codeCoverage());
    } catch (error) {
      if (error instanceof DocsGenArgsError || error instanceof AppFileError) {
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

  /**
   * Узлы без полного набора путей к коду — после итога успешного прогона;
   * на код выхода список не влияет: это подсказка, а не расхождение.
   */
  private static withCoverage(
    result: DocsResult,
    { total, misses }: CodeCoverage,
  ): DocsResult {
    if (!result.ok || misses.length === 0) return result;
    return {
      ...result,
      messages: [
        ...result.messages,
        `docs gen: путь к коду найден не у всех узлов — ${misses.length} из ${total}`,
        ...misses.map(({ id, reasons }) => `  ${id} — ${reasons.join('; ')}`),
      ],
    };
  }

  /** Сверка без записи: расхождения по пути и итог с командой пересборки; файл в ней — только из аргумента. */
  private static check(
    dir: string,
    files: readonly DocsFile[],
    diffs: readonly GeneratedDiff[],
    file: string | undefined,
  ): DocsResult {
    const rebuild = [
      'dmg-core docs gen',
      ...(file === undefined ? [] : [file]),
    ];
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
        ...(diffs.some((diff) => diff.reprinted) ? [REPRINTED] : []),
        `docs gen --check: расхождений — ${diffs.length}; пересобери: ${rebuild.join(' ')}`,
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
    return file === undefined ? { check } : { file, check };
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
}
