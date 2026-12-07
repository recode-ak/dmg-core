import type { Graph } from '../graph';
import type { GraphNode } from '../graph.types';
import type { DocsLinks } from './docs-links';
import { MarkdownText } from './markdown-text';
import { PropsText } from './props-text';

/**
 * Текст узла в дереве состояния (D-121): подписи видов из поставщиков,
 * описание или пометка его отсутствия, шапка страницы и таблицы узлов.
 */
export class NodeText {
  /** Пометка вместо пустого `description`: не отказ, а указание на правило. */
  static readonly NO_DESCRIPTION =
    '_Нет описания — заполни `description` в Def (MAN-01, MAN-02)._';

  private readonly nodeLabels: ReadonlyMap<string, string>;
  private readonly edgeLabels: ReadonlyMap<string, string>;

  constructor(graph: Graph) {
    const { providers } = graph;
    this.nodeLabels = new Map(
      providers.flatMap((p) => p.nodeKinds.map((k) => [k.kind, k.label])),
    );
    this.edgeLabels = new Map(
      providers.flatMap((p) => p.edgeKinds.map((k) => [k.kind, k.label])),
    );
  }

  /** Подпись вида узла из поставщика; вида нет в графе — само имя. */
  kindLabel(kind: string): string {
    return this.nodeLabels.get(kind) ?? kind;
  }

  edgeLabel(kind: string): string {
    return this.edgeLabels.get(kind) ?? kind;
  }

  description(node: GraphNode): string {
    return node.description.trim() === ''
      ? NodeText.NO_DESCRIPTION
      : node.description;
  }

  /** Строки страницы под заголовком: вид, `id`, поставщик, пометки, описание. */
  meta(node: GraphNode, source: string | undefined): string[] {
    const facts = [
      `Вид: ${this.kindLabel(node.kind)} (\`${node.kind}\`)`,
      `id: \`${node.id}\``,
      `поставщик: \`${node.provider}\``,
      ...(node.visible ? ['открыт человеку'] : []),
    ];
    return [
      facts.join(' · '),
      ...(source === undefined ? [] : ['', `Def: \`${source}\``]),
      '',
      this.description(node),
    ];
  }

  /** Таблица строчных узлов: якорь по `id`, описание, свойства, связи. */
  rows(nodes: readonly GraphNode[], links: DocsLinks): string[] {
    return [
      '| Узел | Описание | Свойства | Связи |',
      '|---|---|---|---|',
      ...nodes.map((node) =>
        MarkdownText.row([
          `${MarkdownText.anchor(node.id)}${node.label} ${NodeText.segment(node)}`,
          this.description(node),
          new PropsText(node.props).inline(),
          links.edgeCell(node),
        ]),
      ),
    ];
  }

  /** Таблица страничных узлов: ссылка на страницу, описание, скалярные свойства. */
  pages(nodes: readonly GraphNode[], links: DocsLinks): string[] {
    return [
      '| Узел | Описание | Свойства |',
      '|---|---|---|',
      ...nodes.map((node) =>
        MarkdownText.row([
          `${links.link(node.id)} ${NodeText.segment(node)}`,
          this.description(node),
          new PropsText(node.props).scalars(),
        ]),
      ),
    ];
  }

  private static segment(node: GraphNode): string {
    return `\`${node.id.split('/').at(-1)}\``;
  }
}
