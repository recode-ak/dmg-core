import { EDGE } from './kinds';
import type { WebGraph } from './web-graph';
import type { StageGoal, WebNode } from './web-graph.types';

export interface Transition {
  readonly from: string;
  readonly when: string;
  /** Этап того же процесса. */
  readonly to?: string;
  /** Имя исхода процесса. */
  readonly outcome?: string;
  /** Переход по исходу вложенного процесса. */
  readonly nested?: WebNode;
}

export interface ProcessModel {
  readonly process: WebNode;
  readonly stages: readonly WebNode[];
  readonly outcomes: readonly {
    readonly name: string;
    readonly label: string;
  }[];
  readonly transitions: readonly Transition[];
}

export function processModel(
  g: WebGraph,
  id: string,
): ProcessModel | undefined {
  const process = g.node(id);
  if (!process) return undefined;
  const stages = (process.props.stages ?? []).flatMap(
    (name) => g.node(`${id}/${name}`) ?? [],
  );
  const known = new Set(stages.map((s) => s.id));
  const goal = (step: StageGoal): Pick<Transition, 'to' | 'outcome'> => {
    const to = step.to ? `${id}/${step.to}` : undefined;
    return {
      ...(to && known.has(to) ? { to } : {}),
      ...(step.outcome ? { outcome: step.outcome } : {}),
    };
  };
  const transitions = stages.flatMap((stage) => {
    const own = (stage.props.next ?? []).map(
      (step): Transition => ({
        from: stage.id,
        when: step.when,
        ...goal(step),
      }),
    );
    const inner = (stage.props.nested ?? []).flatMap((nest) => {
      const nested = g
        .targets(stage.id, EDGE.nests)
        .find(
          (p) => p.id === nest.process || p.id.endsWith(`/${nest.process}`),
        );
      if (!nested) return [];
      const label = new Map(
        (nested.props.outcomes ?? []).map((o) => [o.name, o.label]),
      );
      return nest.outcomes.map(
        (o): Transition => ({
          from: stage.id,
          when: label.get(o.name) ?? o.name,
          nested,
          ...goal(o),
        }),
      );
    });
    return [...own, ...inner];
  });
  return {
    process,
    stages,
    outcomes: process.props.outcomes ?? [],
    transitions,
  };
}

export interface StagePlace {
  readonly process: WebNode;
  readonly stage: WebNode;
}

/** Где на путях людей стоит операция. */
export function placesOf(g: WebGraph, operationId: string): StagePlace[] {
  return g.sources(operationId, EDGE.performs).flatMap((stage) => {
    const process = stage.parent ? g.node(stage.parent) : undefined;
    return process ? [{ process, stage }] : [];
  });
}
