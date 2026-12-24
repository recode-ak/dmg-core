import { EDGE, NODE } from './kinds';
import type { WebGraph } from './web-graph';
import type { WebNode } from './web-graph.types';

export interface ModuleLink {
  readonly from: string;
  readonly to: string;
  /** Зависимость объявлена ребром `dependsOn`. */
  readonly declared: boolean;
  /** Чем связаны на деле: вызовы, подписки и прочие рёбра между содержимым модулей. */
  readonly via: readonly {
    readonly kind: string;
    readonly from: WebNode;
    readonly to: WebNode;
  }[];
}

export function moduleLinks(g: WebGraph): ModuleLink[] {
  const links = new Map<
    string,
    {
      from: string;
      to: string;
      declared: boolean;
      via: { kind: string; from: WebNode; to: WebNode }[];
    }
  >();
  for (const edge of g.doc.edges) {
    const from = g.ancestor(edge.from, NODE.module);
    const to = g.ancestor(edge.to, NODE.module);
    if (!from || !to || from.id === to.id) continue;
    const key = `${from.id}>${to.id}`;
    const link = links.get(key) ?? {
      from: from.id,
      to: to.id,
      declared: false,
      via: [],
    };
    links.set(key, link);
    const a = g.node(edge.from);
    const b = g.node(edge.to);
    if (edge.kind === EDGE.dependsOn) link.declared = true;
    else if (a && b) link.via.push({ kind: edge.kind, from: a, to: b });
  }
  return [...links.values()];
}
