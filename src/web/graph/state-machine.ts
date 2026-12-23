import type { WebNode } from './web-graph.types';

export interface StateMachine {
  readonly statuses: readonly {
    readonly name: string;
    readonly label: string;
  }[];
  readonly moves: readonly {
    readonly from: string;
    readonly to: string;
    readonly names: readonly string[];
  }[];
}

export function stateMachine(aggregate: WebNode): StateMachine {
  const statuses = Object.entries(aggregate.props.statuses ?? {}).map(
    ([name, s]) => ({ name, label: s.label ?? name }),
  );
  const moves = new Map<
    string,
    { from: string; to: string; names: string[] }
  >();
  for (const [name, t] of Object.entries(aggregate.props.transitions ?? {})) {
    for (const from of t.from) {
      const key = `${from}>${t.to}`;
      const move = moves.get(key) ?? { from, to: t.to, names: [] };
      move.names.push(name);
      moves.set(key, move);
    }
  }
  return { statuses, moves: [...moves.values()] };
}
