import { ExternalModule } from '../external-module';
import type { Graph } from '../graph';
import type { GraphEdge, GraphNode } from '../graph.types';
import { GraphId } from '../graph-id';
import type { DocsLayout } from './docs-layout';
import type { GraphDocsContext } from './graph-docs.types';
import { MarkdownText } from './markdown-text';
import type { NodeText } from './node-text';
import { PropsText } from './props-text';

/** Сторона ребра относительно узла страницы. */
type Side = {
  readonly arrow: string;
  readonly edges: readonly GraphEdge[];
  readonly end: (edge: GraphEdge) => string;
};

/**
 * Ссылки и связи на одной странице дерева состояния (D-121): путь к дому
 * узла относительно страницы `page`, контекст раздела поставщика, рёбра
 * узла по видам — исходящие, затем входящие; внутри вида — по `id` конца.
 * @see src/graph/docs/state-docs.edges.test.ts
 */
export class DocsLinks {
  constructor(
    private readonly graph: Graph,
    private readonly layout: DocsLayout,
    private readonly text: NodeText,
    private readonly page: string,
  ) {}

  /** Ссылка Markdown на страницу или строку узла; `id` не из графа — код. */
  link(id: string): string {
    const home = this.layout.homeOf(id);
    const node = this.graph.node(id);
    if (home === undefined || node === undefined) return `\`${id}\``;
    const fragment = home.fragment === undefined ? '' : `#${home.fragment}`;
    const mark = ExternalModule.holds(this.graph, node)
      ? ` (${ExternalModule.LABEL})`
      : '';
    return `[${MarkdownText.linkText(node.label)}](${this.to(home.path)}${fragment})${mark}`;
  }

  /**
   * Якорь строки узла — фрагмент из того же `homeOf`, что у `link`: ссылка и
   * якорь не расходятся. У страницы фрагмента нет — якорь по `id`.
   */
  anchor(node: GraphNode): string {
    return MarkdownText.anchor(
      this.layout.homeOf(node.id)?.fragment ?? node.id,
    );
  }

  /** Путь файла дерева относительно страницы. */
  to(path: string): string {
    const from = this.page.split('/').slice(0, -1);
    const target = path.split('/');
    let common = 0;
    while (
      common < from.length &&
      common < target.length - 1 &&
      from[common] === target[common]
    ) {
      common++;
    }
    return [
      ...from.slice(common).map(() => '..'),
      ...target.slice(common),
    ].join('/');
  }

  context(): GraphDocsContext {
    return { graph: this.graph, link: (id) => this.link(id) };
  }

  /** Раздел «Связи» страницы на уровне `md`: строка на вид и направление. */
  edgeLines(node: GraphNode, md: MarkdownText): string[] {
    const texts = this.groupTexts(node);
    if (texts.length === 0) return [];
    return [md.heading('Связи'), '', ...texts.map((text) => `- ${text}`)];
  }

  /** Связи в ячейку строки: те же тексты, что у раздела, через `<br>`. */
  edgeCell(node: GraphNode): string {
    return this.groupTexts(node).join('<br>');
  }

  /** `→ вид: концы` и `← вид: концы` — одна форма для раздела и ячейки. */
  private groupTexts(node: GraphNode): string[] {
    return this.sides(node).flatMap((side) =>
      this.groups(side).map(
        ([kind, edges]) =>
          `${side.arrow} ${this.text.edgeLabel(kind)}: ${edges.map((edge) => this.end(side, edge)).join(', ')}`,
      ),
    );
  }

  private sides(node: GraphNode): Side[] {
    const sides: Side[] = [
      {
        arrow: '→',
        edges: this.graph.outgoing(node.id),
        end: (edge) => edge.to,
      },
      {
        arrow: '←',
        edges: this.graph.incoming(node.id),
        end: (edge) => edge.from,
      },
    ];
    return sides.filter((side) => side.edges.length > 0);
  }

  /** Рёбра стороны по виду (кодовые единицы), внутри — по `id` конца. */
  private groups(side: Side): [string, GraphEdge[]][] {
    const byKind = new Map<string, GraphEdge[]>();
    for (const edge of side.edges) {
      byKind.set(edge.kind, [...(byKind.get(edge.kind) ?? []), edge]);
    }
    return [...byKind.entries()]
      .sort(([a], [b]) => (a === b ? 0 : a < b ? -1 : 1))
      .map(([kind, edges]) => [
        kind,
        edges.sort((a, b) => GraphId.compare(side.end(a), side.end(b))),
      ]);
  }

  private end(side: Side, edge: GraphEdge): string {
    const props = new PropsText(edge.props).inline();
    const link = this.link(side.end(edge));
    return props === '' ? link : `${link} (${props})`;
  }
}
