import { AppGraph } from '../domain/app-graph';
import type { GraphApp } from '../domain/graph-app.types';
import type { Graph } from '../graph';
import type { GraphNode } from '../graph.types';
import { DocsCatalog } from './docs-catalog';
import { DocsLayout } from './docs-layout';
import { DocsLinks } from './docs-links';
import type { DocsFile } from './graph-docs.types';
import { MarkdownText } from './markdown-text';
import { NodeText } from './node-text';
import { PropsText } from './props-text';

/** Источник Def узла (путь от корня проекта); `undefined` — ссылки нет. */
type SourceOf = (node: GraphNode) => string | undefined;

/**
 * Дерево состояния приложения из графа (D-121): `index.md` — карта корней,
 * страница на узел страничного вида, каталоги событий и ошибок. Общий рендер
 * любого узла — шапка, раздел поставщика, свойства, связи, состав, узлы
 * страницы по видам. Детерминирован: ни времени, ни версий, ни абсолютных
 * путей; файлы — по пути.
 * @see src/graph/docs/state-docs.test.ts
 */
export class StateDocs {
  /** Первая строка каждого файла: по ней `docs gen` узнаёт свои файлы при уборке. */
  static readonly MARKER =
    '<!-- Сгенерировано командой dmg-core docs gen из графа приложения — не править. -->';

  /** Виды, чей Def известен по раскладке `gen`: ссылка на исходник только у них. */
  private static readonly SOURCE_KINDS: ReadonlySet<string> = new Set([
    'module',
  ]);

  private readonly graph: Graph;
  private readonly layout: DocsLayout;
  private readonly text: NodeText;

  constructor(
    app: GraphApp,
    private readonly sourceOf: SourceOf = () => undefined,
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
      ...DocsCatalog.DOMAIN.map((catalog) =>
        StateDocs.file(
          catalog.path,
          catalog.lines(this.graph, this.layout, this.text),
        ),
      ),
      ...this.layout.pages().map((node) => this.page(node)),
    ];
    return files.sort((a, b) =>
      a.path === b.path ? 0 : a.path < b.path ? -1 : 1,
    );
  }

  private static file(path: string, lines: readonly string[]): DocsFile {
    return { path, text: `${[StateDocs.MARKER, '', ...lines].join('\n')}\n` };
  }

  /** L0: ссылки на каталоги и секция на корень. */
  private map(): string[] {
    const links = new DocsLinks(
      this.graph,
      this.layout,
      this.text,
      DocsLayout.INDEX,
    );
    const catalogs = DocsCatalog.DOMAIN.map(
      (catalog) => `[${catalog.path}](${catalog.path})`,
    );
    return MarkdownText.blocks([
      [new MarkdownText().heading('Состояние приложения')],
      [`Каталоги: ${catalogs.join(' · ')}`],
      ...this.graph
        .roots()
        .map((root) => [
          MarkdownText.anchor(root.id),
          new MarkdownText(2).heading(root.label),
          '',
          ...this.body(root, links, new MarkdownText(3)),
        ]),
    ]);
  }

  private page(node: GraphNode): DocsFile {
    const path = this.layout.pathOf(node) ?? DocsLayout.INDEX;
    const links = new DocsLinks(this.graph, this.layout, this.text, path);
    return StateDocs.file(path, [
      MarkdownText.anchor(node.id),
      new MarkdownText().heading(node.label),
      '',
      ...this.body(node, links, new MarkdownText(2)),
    ]);
  }

  /** Тело страницы или секции корня; `md` — уровень заголовков разделов. */
  private body(node: GraphNode, links: DocsLinks, md: MarkdownText): string[] {
    const section = this.layout.section(node);
    return MarkdownText.blocks([
      this.text.meta(node, this.source(node)),
      section === undefined ? [] : [...section(node, links.context())],
      new PropsText(node.props).lines(md),
      links.edgeLines(node, md),
      this.composition(node, links, md),
      ...this.hosted(node, links, md),
    ]);
  }

  private source(node: GraphNode): string | undefined {
    return StateDocs.SOURCE_KINDS.has(node.kind)
      ? this.sourceOf(node)
      : undefined;
  }

  /** Состав: потомки по видам; вид каталога — ссылкой на его секцию. */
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
        const fragment = unit === undefined ? '' : `#${unit}`;
        const name =
          catalog === undefined
            ? label
            : `[${label}](${links.to(catalog.path)}${fragment})`;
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
          ...(rows.length > 0 ? ['', ...this.text.rows(rows, links)] : []),
        ];
      });
  }
}
