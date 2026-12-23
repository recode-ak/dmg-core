import type {
  KindSpec,
  WebDocument,
  WebEdge,
  WebNode,
} from './web-graph.types';

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Граф из документа `graph.json` с индексами. О конкретном приложении не знает. */
export class WebGraph {
  private readonly byId = new Map<string, WebNode>();
  private readonly outgoing = new Map<string, WebEdge[]>();
  private readonly incoming = new Map<string, WebEdge[]>();
  private readonly parts = new Map<string, WebNode[]>();
  private readonly nodeKinds = new Map<string, KindSpec>();
  private readonly edgeKinds = new Map<string, KindSpec>();

  constructor(readonly doc: WebDocument) {
    for (const node of doc.nodes) this.byId.set(node.id, node);
    for (const node of doc.nodes)
      if (node.parent) push(this.parts, node.parent, node);
    for (const edge of doc.edges) {
      push(this.outgoing, edge.from, edge);
      push(this.incoming, edge.to, edge);
    }
    for (const provider of doc.providers) {
      for (const kind of provider.nodeKinds)
        this.nodeKinds.set(kind.kind, kind);
      for (const kind of provider.edgeKinds)
        this.edgeKinds.set(kind.kind, kind);
    }
  }

  get nodes(): readonly WebNode[] {
    return this.doc.nodes;
  }

  /** Узел; внешняя ссылка (конец ребра, который не узел) — `undefined`. */
  node(id: string): WebNode | undefined {
    return this.byId.get(id);
  }

  ofKind(...kinds: string[]): WebNode[] {
    return this.nodes.filter((node) => kinds.includes(node.kind));
  }

  children(id: string, kind?: string): WebNode[] {
    const all = this.parts.get(id) ?? [];
    return kind ? all.filter((node) => node.kind === kind) : all;
  }

  out(id: string, kind?: string): WebEdge[] {
    const all = this.outgoing.get(id) ?? [];
    return kind ? all.filter((edge) => edge.kind === kind) : all;
  }

  in(id: string, kind?: string): WebEdge[] {
    const all = this.incoming.get(id) ?? [];
    return kind ? all.filter((edge) => edge.kind === kind) : all;
  }

  /** Узлы, куда ведут связи вида; внешние концы пропускаются. */
  targets(id: string, kind: string): WebNode[] {
    return this.out(id, kind).flatMap((edge) => this.node(edge.to) ?? []);
  }

  sources(id: string, kind: string): WebNode[] {
    return this.in(id, kind).flatMap((edge) => this.node(edge.from) ?? []);
  }

  /** Ближайший узел вида на пути к корню, включая сам узел. */
  ancestor(id: string, kind: string): WebNode | undefined {
    for (
      let node = this.node(id);
      node;
      node = node.parent ? this.node(node.parent) : undefined
    ) {
      if (node.kind === kind) return node;
    }
    return undefined;
  }

  nodeKind(kind: string): KindSpec {
    return this.nodeKinds.get(kind) ?? { kind, label: kind, description: '' };
  }

  edgeKind(kind: string): KindSpec {
    return this.edgeKinds.get(kind) ?? { kind, label: kind, description: '' };
  }
}
