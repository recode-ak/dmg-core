import { ExternalModule } from '../external-module';
import type { Graph } from '../graph';
import type { GraphNode } from '../graph.types';
import { SuppliedModule } from '../supplied-module';
import type { DocsLinks } from './docs-links';
import { MarkdownText } from './markdown-text';
import type { NodeRowOptions } from './node-text.types';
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

  constructor(private readonly graph: Graph) {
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

  /**
   * Строки страницы под заголовком: вид, `id`, пометки, описание, код.
   * Поставщика нет: он свойство вида, а вид и подпись уже называют смысл.
   */
  meta(node: GraphNode, code: readonly string[]): string[] {
    const facts = [
      `Вид: ${this.kindLabel(node.kind)} (\`${node.kind}\`)`,
      `id: \`${node.id}\``,
      ...SuppliedModule.words(node),
      ...(node.visible ? ['открыт человеку'] : []),
      ...(ExternalModule.holds(this.graph, node) ? [ExternalModule.LABEL] : []),
    ];
    return [
      facts.join(' · '),
      '',
      this.description(node),
      ...(code.length === 0 ? [] : ['', `Код: ${NodeText.paths(code)}`]),
    ];
  }

  /**
   * Таблица строчных узлов: якорь, подпись и полный `id`, описание, свойства,
   * связи; колонка «Код» — последней, если путь есть хотя бы у одной строки.
   * Якорь короткий, поэтому полный `id` виден текстом: по нему строку находит
   * поиск.
   */
  rows(
    nodes: readonly GraphNode[],
    links: DocsLinks,
    options: NodeRowOptions = {},
  ): string[] {
    const code = nodes.map((node) => options.codes?.(node) ?? []);
    const withCode = code.some((paths) => paths.length > 0);
    const columns = [
      'Узел',
      'Описание',
      'Свойства',
      'Связи',
      ...(withCode ? ['Код'] : []),
    ];
    return [
      `| ${columns.join(' | ')} |`,
      `|${columns.map(() => '---').join('|')}|`,
      ...nodes.map((node, i) =>
        MarkdownText.row([
          `${links.anchor(node)}${node.label} \`${node.id}\``,
          this.description(node),
          new PropsText(node.props, options.omit?.(node)).inline(
            options.fieldNotes,
          ),
          links.edgeCell(node),
          ...(withCode ? [NodeText.paths(code[i] ?? [])] : []),
        ]),
      ),
    ];
  }

  /** Таблица страничных узлов: ссылка на страницу, описание, скалярные свойства. */
  pages(
    nodes: readonly GraphNode[],
    links: DocsLinks,
    omit?: NodeRowOptions['omit'],
  ): string[] {
    return [
      '| Узел | Описание | Свойства |',
      '|---|---|---|',
      ...nodes.map((node) =>
        MarkdownText.row([
          `${links.link(node.id)} ${NodeText.segment(node)}`,
          this.description(node),
          new PropsText(node.props, omit?.(node)).scalars(),
        ]),
      ),
    ];
  }

  /** Пути в обратных кавычках через `, `. */
  private static paths(paths: readonly string[]): string {
    return paths.map((path) => `\`${path}\``).join(', ');
  }

  private static segment(node: GraphNode): string {
    return `\`${node.id.split('/').at(-1)}\``;
  }
}
