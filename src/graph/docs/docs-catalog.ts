import type { Graph } from '../graph';
import type { GraphNode } from '../graph.types';
import { GraphId } from '../graph-id';
import type { DocsLayout } from './docs-layout';
import { DocsLinks } from './docs-links';
import { MarkdownText } from './markdown-text';
import type { NodeText } from './node-text';

/**
 * Сквозной каталог вида (D-121): узлы вида — строками в одном файле корня
 * дерева, секциями по единице (предок глубины 2), по `id`. Каталоги домена —
 * события и ошибки: их строки нужны в одном месте, а не на страницах
 * агрегатов; страница модуля даёт счётчик и ссылку на секцию.
 * @see src/graph/docs/docs-catalog.test.ts
 */
export class DocsCatalog {
  static readonly DOMAIN: readonly DocsCatalog[] = [
    new DocsCatalog('event', 'events.md', 'События'),
    new DocsCatalog('error', 'errors.md', 'Ошибки'),
  ];

  constructor(
    readonly kind: string,
    readonly path: string,
    private readonly title: string,
  ) {}

  /** Единица узла каталога — якорь его секции. */
  static unitOf(id: string): string {
    return GraphId.parse(id).prefix(2).toString();
  }

  /** Текст файла без маркера: заголовок и секции единиц с таблицей строк. */
  lines(graph: Graph, layout: DocsLayout, text: NodeText): string[] {
    const links = new DocsLinks(graph, layout, text, this.path);
    const units = new Map<string, GraphNode[]>();
    for (const node of graph.nodes()) {
      if (layout.catalogOf(node) !== this) continue;
      const unit = DocsCatalog.unitOf(node.id);
      units.set(unit, [...(units.get(unit) ?? []), node]);
    }
    const sections = [...units.entries()].map(([unit, nodes]) => [
      MarkdownText.anchor(unit),
      new MarkdownText(2).heading(`${links.link(unit)} · \`${unit}\``),
      '',
      ...text.rows(nodes, links),
    ]);
    return MarkdownText.blocks([
      [new MarkdownText().heading(this.title)],
      sections.length === 0 ? ['_Узлов этого вида нет._'] : [],
      ...sections,
    ]);
  }
}
