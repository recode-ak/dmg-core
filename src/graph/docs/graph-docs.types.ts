// Порт раздела страницы состояния (D-121): поставщик графа объявляет, как
// генератор `docs gen` раскладывает узлы его видов и где лежит их код. Типы
// без классов, как порт.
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

/** Место поиска файла: каталог модуля домена, реализации или слоя поставщика (`layers`). */
export type GraphDocsPlace = 'domain' | 'backend' | { readonly layer: string };

/**
 * Слот кода узла: файл `<база>.<suffix>.ts` под каталогом места модуля, где
 * база — имя узла как есть или его kebab-форма.
 */
export type GraphDocsCodeQuery = {
  readonly place: GraphDocsPlace;
  /** Подставляется в `{m}` каталога места. */
  readonly module: string;
  /** Последний сегмент `id` узла. */
  readonly name: string;
  /** Без точек по краям: `uc`, `ui-module`. */
  readonly suffix: string;
  /** Подпапка каталога места. */
  readonly within?: string;
  /** Отсутствие файла — не промах; несколько файлов — промах всегда. */
  readonly optional?: boolean;
};

/** Файл `<база>.<suffix>.ts` прямо в подпапке корня слоя домена, вне модулей. */
export type GraphDocsRootQuery = {
  readonly place: 'domainRoot';
  /** Подпапка корня слоя домена; вне модулей `docs gen` читает только её. */
  readonly within: 'processes';
  readonly name: string;
  readonly suffix: string;
  readonly optional?: boolean;
};

/** Поиск файлов кода для одного узла; промахи копит сам. */
export interface GraphDocsCode {
  /** Путь от корня репозитория, если файл ровно один; иначе пусто. */
  find(query: GraphDocsCodeQuery | GraphDocsRootQuery): readonly string[];
}

/** Объявление вида поставщика; не объявленный вид — страница общим рендером. */
export type GraphDocsKind = {
  readonly kind: string;
  /** По умолчанию `'page'`. */
  readonly layout?: GraphDocsLayout;
  /** Строки Markdown после шапки страницы, перед свойствами и связями; только для `'page'`. */
  section?(node: GraphNode, context: GraphDocsContext): readonly string[];
  /**
   * Ключи свойств, которые `section` вывел сам: «Свойства» страницы их
   * пропускают, иначе значение было бы на странице дважды. У `'page'` — только
   * вместе с `section`; у `'row'` пропускают «Свойства» строки: значение уже
   * видно на странице хозяина или в связях. У корня приложения и в таблице
   * страниц не действует; исключение — процесс поставщика процессов: его
   * ключи таблица страниц пропускает (`DocsLayout.omittedInTable`).
   * Ключа нет у узла — не ошибка.
   */
  readonly owns?: readonly string[];
  /**
   * Пути к коду узла в порядке вывода (Def раньше реализации); у `'page'` и
   * `'row'`. `undefined` — узел не ищется: ни во «всего», ни в промахах.
   */
  code?(node: GraphNode, lookup: GraphDocsCode): readonly string[] | undefined;
};

/** Файл дерева состояния: путь от его каталога через `/` и текст. */
export type DocsFile = {
  readonly path: string;
  readonly text: string;
};
