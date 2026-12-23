import { ExternalModule } from '../external-module';
import type { Graph } from '../graph';
import type { GraphNode } from '../graph.types';
import { GraphId } from '../graph-id';
import type { WalkRow, WalkStep } from './impact-walk.types';
import type { QueryKinds } from './query-kinds';

/**
 * Обход `impact` по пометкам видов (D-123), слоями в ширину: глубина —
 * минимальное число шагов от цели, цель и посещённые узлы в строки не
 * попадают; цель — `ExternalModule.scope` (у внешнего модуля — с потомками). Предшественник узла — меньший `id` предыдущего слоя, при равенстве
 * — меньший вид ребра, подъём к хозяину последним. Слой — по `GraphId.compare`.
 * У цели из многих узлов шаг по вызову идёт раньше прочих: в `through` видна
 * операция, а не ошибка, которую вызывающий тоже повторяет.
 * @see src/graph/query/graph-query.impact.test.ts
 */
export class ImpactWalk {
  constructor(
    private readonly graph: Graph,
    private readonly kinds: QueryKinds,
  ) {}

  /**
   * Зависящие от цели: начала входящих `calls` и `depends`; узел вида-части
   * (и сама цель) добавляет хозяина. Корни не поднимаются.
   */
  dependents(target: GraphNode): readonly WalkRow[] {
    return this.walk(target, [], (node) => this.dependentSteps(node));
  }

  /**
   * Что запускает цель: концы исходящих `launches`, начала входящих
   * `launchedBy`; без подъёмов. Узлы `skip` (зависящие) не повторяются.
   */
  launches(target: GraphNode, skip: readonly string[]): readonly WalkRow[] {
    return this.walk(target, skip, (node) => this.launchSteps(node));
  }

  private walk(
    target: GraphNode,
    skip: readonly string[],
    steps: (node: GraphNode) => readonly WalkStep[],
  ): WalkRow[] {
    let layer = ExternalModule.scope(this.graph, target);
    const visited = new Set([...layer.map((node) => node.id), ...skip]);
    const compare =
      layer.length > 1
        ? (a: WalkStep, b: WalkStep) =>
            this.callRank(a) - this.callRank(b) || ImpactWalk.compareSteps(a, b)
        : ImpactWalk.compareSteps;
    const rows: WalkRow[] = [];
    for (let depth = 1; layer.length > 0; depth++) {
      const best = new Map<string, WalkStep>();
      for (const node of layer) {
        for (const step of steps(node)) {
          if (visited.has(step.node.id)) continue;
          const known = best.get(step.node.id);
          if (known === undefined || compare(step, known) < 0) {
            best.set(step.node.id, step);
          }
        }
      }
      const found = [...best.values()].sort((a, b) =>
        GraphId.compare(a.node.id, b.node.id),
      );
      for (const step of found) {
        visited.add(step.node.id);
        rows.push({ ...step, depth });
      }
      layer = found.map((step) => step.node);
    }
    return rows;
  }

  private callRank({ edge }: WalkStep): number {
    return edge !== undefined && this.kinds.impact(edge) === 'calls' ? 0 : 1;
  }

  private dependentSteps(node: GraphNode): WalkStep[] {
    const steps = this.graph.incoming(node.id).flatMap((edge) => {
      const impact = this.kinds.impact(edge.kind);
      const from = this.graph.node(edge.from);
      if (from === undefined || (impact !== 'calls' && impact !== 'depends')) {
        return [];
      }
      return [{ node: from, through: node.id, edge: edge.kind }];
    });
    const parent =
      node.parent !== undefined && this.kinds.isPart(node.kind)
        ? this.graph.node(node.parent)
        : undefined;
    return parent === undefined
      ? steps
      : [...steps, { node: parent, through: node.id }];
  }

  // Внешний конец `launches` — не узел: строки у него нет.
  private launchSteps(node: GraphNode): WalkStep[] {
    const forward = this.graph
      .outgoing(node.id)
      .filter((edge) => this.kinds.impact(edge.kind) === 'launches')
      .map((edge) => ({ id: edge.to, kind: edge.kind }));
    const back = this.graph
      .incoming(node.id)
      .filter((edge) => this.kinds.impact(edge.kind) === 'launchedBy')
      .map((edge) => ({ id: edge.from, kind: edge.kind }));
    return [...forward, ...back].flatMap(({ id, kind }) => {
      const next = this.graph.node(id);
      return next === undefined
        ? []
        : [{ node: next, through: node.id, edge: kind }];
    });
  }

  private static compareSteps(a: WalkStep, b: WalkStep): number {
    const byThrough = GraphId.compare(a.through, b.through);
    if (byThrough !== 0) return byThrough;
    if (a.edge === undefined || b.edge === undefined) {
      return (a.edge === undefined ? 1 : 0) - (b.edge === undefined ? 1 : 0);
    }
    // Имя вида — сегмент `id`: `GraphId.compare` — порядок кодовых единиц.
    return GraphId.compare(a.edge, b.edge);
  }
}
