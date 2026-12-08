import { AppGraph } from '../domain/app-graph';
import type { GraphApp } from '../domain/graph-app.types';
import type { Graph } from '../graph';
import type { GraphNode } from '../graph.types';
import { GraphId } from '../graph-id';
import { CodePaths } from './code-paths';
import type { CodeCoverage, CodeMiss } from './code-paths.types';
import { DocsCatalog } from './docs-catalog';
import { DocsLayout } from './docs-layout';
import { DocsLinks } from './docs-links';
import type { DocsFile } from './graph-docs.types';
import { MarkdownText } from './markdown-text';
import { NodeText } from './node-text';
import { PropsText } from './props-text';
import type { NodeCode } from './state-docs.types';

/**
 * Дерево состояния приложения из графа (D-121): `index.md` — карта корней,
 * страница на узел страничного вида, каталоги событий и ошибок на модуль.
 * Якорь — только у строк и корней: на страницу ссылаются без фрагмента, а
 * `id` страницы — в её шапке. Общий рендер любого узла — шапка с путями к
 * коду, раздел поставщика, связи, состав, узлы страницы по видам, свойства.
 * Детерминирован: ни времени, ни версий, ни абсолютных путей; файлы — по пути.
 * @see src/graph/docs/state-docs.test.ts
 */
export class StateDocs {
  /** Первая строка каждого файла: по ней `docs gen` узнаёт свои файлы при уборке. */
  static readonly MARKER = '<!-- dmg-core docs gen — не править -->';

  /** D-122: граница под заголовком корня и страницы модуля — состояние карта, а не код. */
  static readonly BOUNDARY =
    'Карта графа: что есть и кто с кем связан. Логики внутри узлов (ветвления, порядок проверок), значений (сроки, лимиты), текстов интерфейса, вызовов вне графа (скрипты) и тестов здесь нет — они в коде, путь — строка «Код:».';

  private readonly graph: Graph;
  private readonly layout: DocsLayout;
  private readonly text: NodeText;
  private readonly codes = new Map<string, NodeCode>();

  /** Без `codePaths` файлы кода не читались: «Кода» нет, искомые узлы — промахи. */
  constructor(
    app: GraphApp,
    private readonly codePaths: CodePaths = CodePaths.empty(),
  ) {
    const appGraph = new AppGraph(app);
    this.graph = appGraph.build();
    this.layout = new DocsLayout(
      this.graph,
      appGraph.providers(),
      DocsCatalog.DOMAIN,
    );
    this.text = new NodeText(this.graph);
  }

  files(): readonly DocsFile[] {
    const files = [
      StateDocs.file(DocsLayout.INDEX, this.map()),
      ...this.layout
        .catalogs()
        .flatMap((catalog) =>
          catalog
            .units(this.graph, this.layout)
            .map((unit) =>
              StateDocs.file(
                catalog.pathOf(unit),
                catalog.lines(this.graph, this.layout, this.text, unit),
              ),
            ),
        ),
      ...this.layout.pages().map((node) => this.page(node)),
    ];
    return files.sort((a, b) =>
      a.path === b.path ? 0 : a.path < b.path ? -1 : 1,
    );
  }

  /**
   * Покрытие путями к коду: узлы, которые ищет `code` их вида; промах —
   * узел, у которого хоть один обязательный слот не дал ровно один файл.
   * Промахи — по `id`.
   */
  codeCoverage(): CodeCoverage {
    const searched = this.graph
      .nodes()
      .filter((node) => this.codeOf(node).searched);
    const misses: CodeMiss[] = searched.flatMap((node) => {
      const { reasons } = this.codeOf(node);
      return reasons.length === 0 ? [] : [{ id: node.id, reasons }];
    });
    return {
      total: searched.length,
      misses: misses.sort((a, b) => (a.id === b.id ? 0 : a.id < b.id ? -1 : 1)),
    };
  }

  /** Файл собран `docs gen`: первая строка — маркер. */
  static owns(text: string): boolean {
    const [first = ''] = text.split('\n', 1);
    return first === StateDocs.MARKER;
  }

  private static file(path: string, lines: readonly string[]): DocsFile {
    return { path, text: `${[StateDocs.MARKER, '', ...lines].join('\n')}\n` };
  }

  /** L0: секция на корень, в ней оглавление файлов каталогов его модулей. */
  private map(): string[] {
    const links = new DocsLinks(
      this.graph,
      this.layout,
      this.text,
      DocsLayout.INDEX,
    );
    return MarkdownText.blocks([
      [
        new MarkdownText().heading('Состояние приложения'),
        '',
        StateDocs.BOUNDARY,
      ],
      ...this.graph
        .roots()
        .map((root) =>
          MarkdownText.blocks([
            [
              links.anchor(root),
              new MarkdownText(2).heading(root.label),
              '',
              ...this.body(root, links, new MarkdownText(3)),
            ],
            DocsCatalog.toc(this.graph, this.layout, root, links),
          ]),
        ),
    ]);
  }

  private page(node: GraphNode): DocsFile {
    const path = this.layout.pathOf(node) ?? DocsLayout.INDEX;
    const links = new DocsLinks(this.graph, this.layout, this.text, path);
    const unit = GraphId.parse(node.id).segments.length === 2;
    return StateDocs.file(path, [
      new MarkdownText().heading(node.label),
      '',
      ...(unit ? [StateDocs.BOUNDARY, ''] : []),
      ...this.body(node, links, new MarkdownText(2)),
    ]);
  }

  /**
   * Тело страницы или секции корня; `md` — уровень заголовков разделов.
   * Суть сверху, детали ниже: связи, состав и узлы страницы — обзор,
   * «Свойства» (схемы, JSON) — последним.
   */
  private body(node: GraphNode, links: DocsLinks, md: MarkdownText): string[] {
    return MarkdownText.blocks([
      this.text.meta(node, this.codeOf(node).paths),
      [...this.layout.section(node, links.context())],
      links.edgeLines(node, md),
      this.composition(node, links, md),
      ...this.hosted(node, links, md),
      new PropsText(node.props, this.layout.owned(node)).lines(md),
    ]);
  }

  // Один вызов `code` на узел: поставщик вправе быть дорогим, а промахи
  // `lookup` копятся по вызовам.
  private codeOf(node: GraphNode): NodeCode {
    const known = this.codes.get(node.id);
    if (known !== undefined) return known;
    const lookup = this.codePaths.lookup();
    const found = this.layout.code(node, lookup);
    const code: NodeCode = {
      searched: found !== undefined,
      paths: [
        ...new Set((found ?? []).filter((path) => typeof path === 'string')),
      ],
      reasons: lookup.misses(),
    };
    this.codes.set(node.id, code);
    return code;
  }

  /**
   * Состав: потомки по видам; вид каталога — ссылкой на файл каталога
   * единицы узла. У корня ссылки нет: оглавление в той же секции.
   */
  private composition(
    node: GraphNode,
    links: DocsLinks,
    md: MarkdownText,
  ): string[] {
    const counts = new Map<string, number>();
    for (const other of this.graph.nodes()) {
      if (!other.id.startsWith(`${node.id}/`)) continue;
      counts.set(other.kind, (counts.get(other.kind) ?? 0) + 1);
    }
    if (counts.size === 0) return [];
    const unit = this.layout.isRoot(node)
      ? undefined
      : DocsCatalog.unitOf(node.id);
    const rows = [...counts.keys()]
      .sort((a, b) => this.layout.compareKinds(a, b))
      .map((kind) => {
        const label = this.text.kindLabel(kind);
        const catalog = this.layout.catalogFor(kind);
        const name =
          catalog === undefined || unit === undefined
            ? label
            : `[${label}](${links.to(catalog.pathOf(unit))})`;
        return MarkdownText.row([name, String(counts.get(kind))]);
      });
    return [md.heading('Состав'), '', '| Вид | Узлов |', '|---|---|', ...rows];
  }

  /** Узлы, которые выводит страница: таблица на вид, в порядке видов. */
  private hosted(
    node: GraphNode,
    links: DocsLinks,
    md: MarkdownText,
  ): string[][] {
    const byKind = new Map<string, GraphNode[]>();
    for (const child of this.layout.hosted(node)) {
      byKind.set(child.kind, [...(byKind.get(child.kind) ?? []), child]);
    }
    return [...byKind.entries()]
      .sort(([a], [b]) => this.layout.compareKinds(a, b))
      .map(([kind, nodes]) => {
        const pages = nodes.filter((child) => this.layout.isPage(child));
        const rows = nodes.filter((child) => !this.layout.isPage(child));
        return [
          md.heading(this.text.kindLabel(kind)),
          ...(pages.length > 0 ? ['', ...this.text.pages(pages, links)] : []),
          ...(rows.length > 0
            ? [
                '',
                ...this.text.rows(rows, links, {
                  codes: (row) => this.codeOf(row).paths,
                }),
              ]
            : []),
        ];
      });
  }
}
