import type { GraphNode } from '../graph.types';

/** Шаг обхода к узлу: предшественник и вид ребра; у подъёма к хозяину вида нет. */
export type WalkStep = {
  readonly node: GraphNode;
  readonly through: string;
  readonly edge?: string;
};

/** Узел, достигнутый обходом, на минимальной глубине. */
export type WalkRow = WalkStep & { readonly depth: number };
