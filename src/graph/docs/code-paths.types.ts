import type { GraphDocsCode } from './graph-docs.types';

/**
 * Раскладка каталогов для поиска кода: структурно совместима с `GenLayout`;
 * от раскладки генератора граф не зависит, от его правил имён — зависит.
 * Пути — от корня репозитория.
 */
export type CodeLayout = {
  domainDir(module: string): string;
  backendDir(module: string): string;
  /** Только для имён из `layerNames()`. */
  layerDir(layer: string, module: string): string;
  layerNames(): string[];
};

/** Файл кода в индексе: путь от корня через `/` и база имени до первой точки. */
export type CodeFile = { readonly path: string; readonly base: string };

/** Узел без полного набора путей и причины по слотам в порядке поиска. */
export type CodeMiss = {
  readonly id: string;
  readonly reasons: readonly string[];
};

/** Покрытие путями к коду: всего искомых узлов и промахи по `id`. */
export type CodeCoverage = {
  readonly total: number;
  readonly misses: readonly CodeMiss[];
};

/** Поиск кода одного узла: `find` для поставщика и накопленные промахи. */
export interface CodeSearch extends GraphDocsCode {
  /** Причины промахов в порядке вызовов `find`. */
  misses(): readonly string[];
}
