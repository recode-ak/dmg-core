import { ExternalModule } from '../external-module';
import type { Graph } from '../graph';
import type { GraphNode } from '../graph.types';
import type { GraphEdgeImpact } from '../kind-registry.types';
import type { QueryEdge, QueryRef } from './graph-query.types';

/**
 * Подписи и пометки видов из `Graph.providers` для запросов (D-123) —
 * единственное место их чтения. Вид дают две версии поставщика — берётся
 * последняя по тексту версии: записи отсортированы по `name, version`.
 * Пометка вне перечисления (поставщик новее ядра) читается как «нет поля».
 */
export class QueryKinds {
  private static readonly IMPACTS: readonly GraphEdgeImpact[] = [
    'calls',
    'depends',
    'launches',
    'launchedBy',
  ];

  private readonly nodeLabels = new Map<string, string>();
  private readonly edgeLabels = new Map<string, string>();
  private readonly parts = new Set<string>();
  private readonly impacts = new Map<string, GraphEdgeImpact>();

  constructor(private readonly graph: Graph) {
    for (const provider of graph.providers) {
      for (const { kind, label, partOfParent } of provider.nodeKinds) {
        this.nodeLabels.set(kind, label);
        if (partOfParent === true) this.parts.add(kind);
        else this.parts.delete(kind);
      }
      for (const { kind, label, impact } of provider.edgeKinds) {
        this.edgeLabels.set(kind, label);
        const known = QueryKinds.IMPACTS.find((value) => value === impact);
        if (known === undefined) this.impacts.delete(kind);
        else this.impacts.set(kind, known);
      }
    }
  }

  /** Пометка вида ребра; нет или неизвестна — `undefined`. */
  impact(edgeKind: string): GraphEdgeImpact | undefined {
    return this.impacts.get(edgeKind);
  }

  /** Узел вида — часть хозяина: изменение узла затрагивает `parent`. */
  isPart(nodeKind: string): boolean {
    return this.parts.has(nodeKind);
  }

  /** Ссылка на узел; вид без описания подписан своим именем. */
  ref(node: GraphNode): QueryRef {
    return {
      id: node.id,
      kind: node.kind,
      kindLabel: this.nodeLabel(node.kind),
      label: node.label,
      ...(ExternalModule.holds(this.graph, node) ? { external: true } : {}),
    };
  }

  nodeLabel(kind: string): string {
    return this.nodeLabels.get(kind) ?? kind;
  }

  edge(kind: string): QueryEdge {
    return { kind, label: this.edgeLabels.get(kind) ?? kind };
  }
}
