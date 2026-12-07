// Порт раздела страницы состояния (D-121): поставщик графа объявляет, как
// генератор `docs gen` раскладывает узлы его видов. Типы без классов, как порт.
import type { Graph } from '../graph';
import type { GraphNode } from '../graph.types';

/** Раскладка вида: своя страница или строка таблицы на странице предка. */
export type GraphDocsLayout = 'page' | 'row';

/** Контекст раздела: граф и ссылка на узел относительно рендерящейся страницы. */
export type GraphDocsContext = {
  readonly graph: Graph;
  /** Ссылка Markdown на страницу или строку узла; `id` не из графа — код без ссылки. */
  link(id: string): string;
};

/** Объявление вида поставщика; не объявленный вид — страница общим рендером. */
export type GraphDocsKind = {
  readonly kind: string;
  /** По умолчанию `'page'`. */
  readonly layout?: GraphDocsLayout;
  /** Строки Markdown после шапки страницы, перед свойствами и связями; только для `'page'`. */
  section?(node: GraphNode, context: GraphDocsContext): readonly string[];
};

/** Файл дерева состояния: путь от его каталога через `/` и текст. */
export type DocsFile = {
  readonly path: string;
  readonly text: string;
};
