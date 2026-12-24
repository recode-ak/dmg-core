import type { Point } from './scene.types';

export interface Spot {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface TrunkLink {
  readonly from: Spot;
  /** Правый край колонки, из которой выходит линия. */
  readonly edge: number;
  readonly to: Spot;
}

export interface TrunkOptions {
  /** Ряды полосы, ближний — первым. */
  readonly rows: readonly (readonly Spot[])[];
  /** Край середины, за которым начинается полоса. */
  readonly border: number;
  /** Полоса снизу — 1, сверху — -1. */
  readonly dir: 1 | -1;
}

/** Шаг между соседними стволами и между уровнями над полосой. */
export const TRUNK_STEP = 6;
const FIRST = 11;
const CLEAR = 8;

/**
 * Линии от узлов колонок к полосе сверху или снизу. Ствол идёт в промежутке
 * между колонками, один на узел; ряды полосы обходит между узлами.
 */
export function trunks(
  links: readonly TrunkLink[],
  { rows, border, dir }: TrunkOptions,
): Map<string, Point[]> {
  const sources = [...new Map(links.map((l) => [l.from.key, l])).values()];
  // Ближе к колонке — ствол узла, что ближе к полосе: стволы не режут выходы соседей.
  const trunkOf = new Map(
    sources.map((l) => {
      const before = sources.filter(
        (o) => o.edge === l.edge && dir * (o.from.y - l.from.y) > 0,
      ).length;
      const lane = dir === 1 ? before * 2 : before * 2 + 1;
      return [l.from.key, l.edge + FIRST + lane * (TRUNK_STEP / 2)];
    }),
  );
  const levels = [...trunkOf].sort((a, b) => a[1] - b[1]).map(([key]) => key);
  return new Map(
    links.map(({ from, to }) => {
      const x = trunkOf.get(from.key) ?? from.x;
      const out = from.y + dir * (from.h / 2 - 9);
      let y = border + dir * (10 + levels.indexOf(from.key) * TRUNK_STEP);
      const points: Point[] = [
        [from.x + from.w / 2, out],
        [x, out],
        [x, y],
      ];
      const depth = rows.findIndex((row) => row.some((s) => s.key === to.key));
      for (const row of rows.slice(0, Math.max(0, depth))) {
        const at = gapNear(row, to.x);
        points.push([at, y]);
        y = Math.max(...row.map((s) => dir * s.y + s.h / 2)) * dir + dir * 9;
        points.push([at, y]);
      }
      points.push([to.x, y], [to.x, to.y - dir * (to.h / 2 + 2)]);
      return [`${from.key}>${to.key}`, points.filter(isTurn)];
    }),
  );
}

/** Ближайшее к `x` место между узлами ряда. */
function gapNear(row: readonly Spot[], x: number): number {
  const isFree = (at: number): boolean =>
    row.every((s) => Math.abs(at - s.x) >= s.w / 2 + CLEAR - 1);
  const spots = [
    x,
    ...row.flatMap((s) => [s.x - s.w / 2 - CLEAR, s.x + s.w / 2 + CLEAR]),
  ].filter(isFree);
  return spots.sort((a, b) => Math.abs(a - x) - Math.abs(b - x))[0] ?? x;
}

function isTurn(p: Point, i: number, all: readonly Point[]): boolean {
  const before = all[i - 1];
  return !before || Math.hypot(p[0] - before[0], p[1] - before[1]) > 0.5;
}
