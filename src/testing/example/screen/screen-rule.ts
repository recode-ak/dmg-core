import type { Graph, GraphFinding, GraphRule } from '#core/graph/index';

/**
 * `SCR-01`: экран без единого UC, отступление — записью долга по узлу экрана
 * (D-120). Префикс `SCR` принадлежит этому поставщику (ARC-13).
 */
export class ScreenWithoutUcRule implements GraphRule {
  readonly id = 'SCR-01';
  readonly debt = true;

  check(graph: Graph): readonly GraphFinding[] {
    return graph
      .nodes()
      .filter(
        (n) => n.kind === 'screen' && graph.outgoing(n.id, 'uses').length === 0,
      )
      .map((n) => ({
        message: `экран ${n.id} не вызывает ни одного UC`,
        node: n.id,
      }));
  }
}
