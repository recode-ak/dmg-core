import { isKebab } from '../../gen/naming';
import { CodeLookup } from './code-lookup';
import type { CodeFile, CodeLayout, CodeSearch } from './code-paths.types';

/**
 * Индекс файлов кода проекта по суффиксу вида (`<база>.<суффикс>.ts`) и
 * раскладка каталогов: источник путей к коду узлов дерева состояния. Диск
 * не читает: список файлов даёт вызывающий (`docs gen` — `CodeScan`), его
 * порядок на ответ не влияет.
 * @see src/graph/docs/code-paths.test.ts
 */
export class CodePaths {
  private constructor(
    private readonly layout: CodeLayout | undefined,
    private readonly files: ReadonlyMap<string, readonly CodeFile[]>,
  ) {}

  /** Индекс по путям от корня репозитория; база файла — только kebab-имя. */
  static of(layout: CodeLayout, files: readonly string[]): CodePaths {
    const bySuffix = new Map<string, CodeFile[]>();
    for (const path of new Set(files.map((f) => CodeLookup.normalize(f)))) {
      const name = path.slice(path.lastIndexOf('/') + 1);
      if (!name.endsWith('.ts')) continue;
      const stem = name.slice(0, -'.ts'.length);
      const dot = stem.indexOf('.');
      const base = stem.slice(0, dot);
      if (dot < 0 || !isKebab(base)) continue;
      const suffix = stem.slice(dot + 1);
      bySuffix.set(suffix, [...(bySuffix.get(suffix) ?? []), { path, base }]);
    }
    return new CodePaths(layout, bySuffix);
  }

  /** Файлы не читались: ничего не найдено, обязательные слоты — промахи. */
  static empty(): CodePaths {
    return new CodePaths(undefined, new Map());
  }

  /** Свежий поиск на один узел: промахи копятся в нём. */
  lookup(): CodeSearch {
    return new CodeLookup(this.layout, this.files);
  }
}
