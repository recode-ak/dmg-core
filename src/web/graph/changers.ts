import { byPerson, type Entry, entries } from './entries';
import { EDGE, isQuery } from './kinds';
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
  /** Задания, которые данные просматривают: меняют ли, граф не говорит — в счёт меняющих не входят. */
  readonly viewers: readonly Changer[];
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
  const person = (c: Changer): boolean => byPerson(g, c.operation);
  const views = (c: Changer): boolean => c.mode === 'scans';
  return {
    people: all.filter(person),
    program: all.filter((c) => !person(c) && !views(c)),
    viewers: all.filter(views),
  };
}
