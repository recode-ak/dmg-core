import { EDGE, isQuery, NODE } from './kinds';
import type { WebGraph } from './web-graph';
import type { WebNode } from './web-graph.types';

/**
 * Насколько граф уверен, что операция меняет агрегат:
 * `changes` — команда управляет им либо операция публикует его событие; `works` — реакция работает с ним;
 * `scans` — задание его просматривает, меняет ли — граф не говорит.
 */
export type TouchMode = 'changes' | 'works' | 'scans' | 'reads';

export function touchMode(
  g: WebGraph,
  operation: WebNode,
  aggregateId: string,
): TouchMode {
  if (isQuery(operation)) return 'reads';
  if (operation.kind === NODE.useCase) return 'changes';
  if (
    g
      .targets(operation.id, EDGE.emits)
      .some((event) => event.parent === aggregateId)
  )
    return 'changes';
  return operation.kind === NODE.job ? 'scans' : 'works';
}
