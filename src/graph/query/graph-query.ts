import type { NodeCodeResolver } from '../docs/node-code-resolver';
import { ExternalModule } from '../external-module';
import type { Graph } from '../graph';
import type { GraphNode } from '../graph.types';
import { GraphId } from '../graph-id';
import type {
  EdgeEnd,
  EdgeGroup,
  ImpactResult,
  ImpactRow,
  ImpactTotal,
  QueryNode,
  ShowOptions,
  ShowResult,
  WhoCallsCaller,
  WhoCallsGroup,
  WhoCallsResult,
} from './graph-query.types';
import { ImpactWalk } from './impact-walk';
import type { WalkRow } from './impact-walk.types';
import { QueryKinds } from './query-kinds';

// Имя вида — сегмент `id` (`KindRegistry`): виды упорядочивает `GraphId.compare`,
// на одном сегменте это порядок кодовых единиц.

/** Связь узла в `show`: вид, второй конец и часть хозяина, чьё это ребро. */
type Link = {
  readonly kind: string;
  readonly id: string;
  readonly owner?: GraphNode;
};

/**
 * Запросы к графу по пометкам видов (D-123): `show` — узел и все его связи,
 * `whoCalls` — кто обращается (`calls`), `impact` — кто зависит и что
 * запускается. Принимают найденный узел (`GraphIdResolver`). Группы — по
 * виду ребра, внутри — по `id` второго конца. С `codes` у узлов ответа есть
 * пути к коду; результат — простые данные.
 * @see src/graph/query/graph-query.show.test.ts
 */
export class GraphQuery {
  private readonly kinds: QueryKinds;
  private readonly walker: ImpactWalk;

  constructor(
    private readonly graph: Graph,
    private readonly codes?: NodeCodeResolver,
  ) {
    this.kinds = new QueryKinds(graph);
    this.walker = new ImpactWalk(graph, this.kinds);
  }

  /**
   * Узел и связи в обе стороны, любого вида. У хозяина — и исходящие рёбра
   * его прямых частей (`owner`). `limit` режет каждую группу.
   */
  show(node: GraphNode, options: ShowOptions = {}): ShowResult {
    const parts = this.graph
      .children(node.id)
      .filter((child) => this.kinds.isPart(child.kind));
    const outgoing: Link[] = [
      ...this.graph
        .outgoing(node.id)
        .map((edge) => ({ kind: edge.kind, id: edge.to })),
      ...parts.flatMap((part) =>
        this.graph
          .outgoing(part.id)
          .map((edge) => ({ kind: edge.kind, id: edge.to, owner: part })),
      ),
    ];
    const incoming: Link[] = this.graph
      .incoming(node.id)
      .map((edge) => ({ kind: edge.kind, id: edge.from }));
    return {
      node: { ...this.queryNode(node), description: node.description },
      outgoing: this.groups(outgoing, options.limit),
      incoming: this.groups(incoming, options.limit),
    };
  }

  /**
   * Начала входящих рёбер с пометкой `calls`. У внешнего модуля — в него и в
   * любого потомка снаружи: вызывающий один раз, `calls` — кого он зовёт.
   */
  whoCalls(node: GraphNode): WhoCallsResult {
    const scope = ExternalModule.scope(this.graph, node);
    const inside = new Set(
      scope.length > 1 ? scope.map((part) => part.id) : [],
    );
    const byKind = new Map<string, Map<GraphNode, string[]>>();
    for (const called of scope) {
      for (const edge of this.graph.incoming(called.id)) {
        const caller = this.graph.node(edge.from);
        if (
          caller === undefined ||
          inside.has(caller.id) ||
          this.kinds.impact(edge.kind) !== 'calls'
        ) {
          continue;
        }
        const callers = byKind.get(edge.kind) ?? new Map();
        byKind.set(edge.kind, callers);
        const calls = callers.get(caller) ?? [];
        callers.set(caller, called === node ? calls : [...calls, called.id]);
      }
    }
    const groups: WhoCallsGroup[] = [...byKind.keys()]
      .sort(GraphId.compare)
      .map((kind) => ({
        edge: this.kinds.edge(kind),
        callers: [...(byKind.get(kind) ?? [])]
          .sort(([a], [b]) => GraphId.compare(a.id, b.id))
          .map(([caller, calls]) => this.caller(caller, calls)),
      }));
    const callers = new Set(
      groups.flatMap((group) => group.callers.map((caller) => caller.id)),
    );
    return { target: this.queryNode(node), total: callers.size, groups };
  }

  private caller(node: GraphNode, calls: readonly string[]): WhoCallsCaller {
    return {
      ...this.queryNode(node),
      ...(calls.length === 0 ? {} : { calls: calls.toSorted(GraphId.compare) }),
    };
  }

  /** Зависящие от узла и то, что он запускает; узел из «зависят» в «запускает» не повторяется. */
  impact(node: GraphNode): ImpactResult {
    const dependents = this.walker.dependents(node);
    const launches = this.walker.launches(
      node,
      dependents.map((row) => row.node.id),
    );
    return {
      target: this.queryNode(node),
      dependents: dependents.map((row) => this.row(row)),
      launches: launches.map((row) => this.row(row)),
      totals: this.totals(dependents, launches),
    };
  }

  private groups(links: readonly Link[], limit?: number): EdgeGroup[] {
    const byKind = new Map<string, Link[]>();
    for (const link of links) {
      byKind.set(link.kind, [...(byKind.get(link.kind) ?? []), link]);
    }
    return [...byKind.keys()].sort(GraphId.compare).map((kind) => {
      const all = (byKind.get(kind) ?? []).sort(GraphQuery.compareLinks);
      const ends = all
        .slice(0, limit ?? all.length)
        .map((link) => this.end(link));
      return {
        edge: this.kinds.edge(kind),
        total: all.length,
        ends,
        hidden: all.length - ends.length,
      };
    });
  }

  // По второму концу; при равном — своё ребро хозяина раньше рёбер частей.
  private static compareLinks(a: Link, b: Link): number {
    return (
      GraphId.compare(a.id, b.id) ||
      GraphId.compare(a.owner?.id ?? '', b.owner?.id ?? '')
    );
  }

  private end(link: Link): EdgeEnd {
    const node = this.graph.node(link.id);
    return {
      id: link.id,
      ...(node === undefined ? {} : { node: this.queryNode(node) }),
      ...(link.owner === undefined
        ? {}
        : { owner: this.kinds.ref(link.owner) }),
    };
  }

  private row({ node, depth, through, edge }: WalkRow): ImpactRow {
    return {
      node: this.queryNode(node),
      depth,
      through,
      ...(edge === undefined ? {} : { edge: this.kinds.edge(edge) }),
    };
  }

  private totals(
    dependents: readonly WalkRow[],
    launches: readonly WalkRow[],
  ): ImpactTotal[] {
    const counts = new Map<string, { dependents: number; launches: number }>();
    const count = (kind: string) => {
      const known = counts.get(kind) ?? { dependents: 0, launches: 0 };
      counts.set(kind, known);
      return known;
    };
    for (const row of dependents) count(row.node.kind).dependents++;
    for (const row of launches) count(row.node.kind).launches++;
    return [...counts.keys()].sort(GraphId.compare).map((kind) => ({
      kind,
      kindLabel: this.kinds.nodeLabel(kind),
      ...count(kind),
    }));
  }

  private queryNode(node: GraphNode): QueryNode {
    const parent =
      node.parent === undefined ? undefined : this.graph.node(node.parent);
    return {
      ...this.kinds.ref(node),
      ...(parent === undefined ? {} : { parent: this.kinds.ref(parent) }),
      ...(this.codes === undefined ? {} : { code: this.codes.resolve(node) }),
    };
  }
}
