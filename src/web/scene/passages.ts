import {
  type Box,
  type Layered,
  type LayeredOptions,
  layered,
  type Pair,
} from './layout';
import type { Point } from './scene.types';

/** Высота места, которое линия занимает в чужой колонке. */
const SLOT = 4;
/** Отступ скобки между узлами одной колонки. */
const BRACKET = 16;

export interface Passages extends Layered {
  /** Связь `from>to` → точки, через которые она обходит чужие узлы. */
  readonly via: ReadonlyMap<string, readonly Point[]>;
}

/** Колонки, в которых линия через чужую колонку получает своё место и не идёт сквозь узлы. */
export function passages(
  boxes: readonly (Box & { readonly rank: number })[],
  pairs: readonly Pair[],
  options: LayeredOptions,
): Passages {
  const rankOf = new Map(boxes.map((b) => [b.key, b.rank]));
  const ranks = [...new Set(rankOf.values())].sort((a, b) => a - b);
  const slots = new Map<string, (Box & { readonly rank: number })[]>();
  const steps = pairs.flatMap((pair): Pair[] => {
    const a = rankOf.get(pair.from);
    const b = rankOf.get(pair.to);
    if (a === undefined || b === undefined) return [];
    const between = ranks.filter(
      (r) => r > Math.min(a, b) && r < Math.max(a, b),
    );
    if (a > b) between.reverse();
    const mine = between.map((rank) => ({
      key: `slot:${pair.from}>${pair.to}:${rank}`,
      w: 0,
      h: SLOT,
      rank,
    }));
    slots.set(`${pair.from}>${pair.to}`, mine);
    const chain = [pair.from, ...mine.map((s) => s.key), pair.to];
    return chain.slice(1).map((to, i) => ({ from: chain[i] ?? to, to }));
  });
  const { at, columns } = layered(
    [...boxes, ...[...slots.values()].flat()],
    steps,
    options,
  );
  const via = new Map<string, readonly Point[]>();
  for (const { from, to } of pairs) {
    const key = `${from}>${to}`;
    const a = at.get(from);
    const b = at.get(to);
    if (!a || !b) continue;
    const column = columns.get(rankOf.get(from) ?? 0);
    if (from !== to && column && rankOf.get(from) === rankOf.get(to)) {
      const x = column.x + column.w / 2 + BRACKET;
      via.set(key, [
        [x, a.y],
        [x, b.y],
      ]);
      continue;
    }
    const dir = b.x >= a.x ? 1 : -1;
    const points = (slots.get(key) ?? []).flatMap((slot): Point[] => {
      const y = at.get(slot.key)?.y ?? 0;
      const { x, w } = columns.get(slot.rank) ?? { x: 0, w: 0 };
      return [
        [x - (dir * w) / 2, y],
        [x + (dir * w) / 2, y],
      ];
    });
    if (points.length > 0) via.set(key, points);
  }
  return { at, columns, via };
}
