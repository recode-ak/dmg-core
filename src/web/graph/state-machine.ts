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

/** Состояния, между которыми можно ходить в любую сторону: по три и больше. */
export function freeGroups({ statuses, moves }: StateMachine): string[][] {
  const pairs = new Set(moves.map((m) => `${m.from}>${m.to}`));
  const mutual = (a: string, b: string): boolean =>
    pairs.has(`${a}>${b}`) && pairs.has(`${b}>${a}`);
  const groups: string[][] = [];
  const taken = new Set<string>();
  for (const { name } of statuses) {
    if (taken.has(name)) continue;
    const group = [name];
    for (const other of statuses)
      if (
        other.name !== name &&
        !taken.has(other.name) &&
        group.every((x) => mutual(x, other.name))
      )
        group.push(other.name);
    if (group.length < 3) continue;
    groups.push(group);
    for (const x of group) taken.add(x);
  }
  return groups;
}
