import { type Entry, entries } from './entries';
import { EDGE, isQuery, NODE } from './kinds';
import { type TouchMode, touchMode } from './touch-mode';
import type { WebGraph } from './web-graph';
import type { WebNode } from './web-graph.types';

export interface Changer {
  readonly operation: WebNode;
  readonly mode: TouchMode;
  readonly entries: readonly Entry[];
  /** Операции, которые вызывают эту. */
  readonly calledBy: readonly WebNode[];
}

export interface Changers {
  /** Человек: у операции есть кнопка, её запускает его поступок в мессенджере или её вправе вызвать человек. */
  readonly people: readonly Changer[];
  /** Без человека: реакции, задания и операции, которые вызывает только программа. */
  readonly program: readonly Changer[];
}

export function changers(g: WebGraph, aggregateId: string): Changers {
  const all = g
    .sources(aggregateId, EDGE.touches)
    .filter((op) => !isQuery(op))
    .map(
      (operation): Changer => ({
        operation,
        mode: touchMode(g, operation, aggregateId),
        entries: entries(g, operation.id),
        calledBy: g.sources(operation.id, EDGE.calls),
      }),
    );
  const byPerson = (c: Changer): boolean =>
    c.operation.kind === NODE.useCase &&
    (c.entries.length > 0 ||
      (c.operation.props.callers ?? []).some((who) => who !== 'system'));
  return {
    people: all.filter(byPerson),
    program: all.filter((c) => !byPerson(c)),
  };
}
