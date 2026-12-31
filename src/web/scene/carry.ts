import type { Area } from './camera';
import type { Band, Point, Scene } from './scene.types';
import { isInside } from './trace';

/**
 * Что едет за указателем. Рамка-предмет — со всем, что внутри, и за любую свою
 * карточку; узел вне таких рамок — один; пусто — тянут сам холст.
 * @see src/web/scene/carry.test.ts
 */
export function carriedWith(
  { nodes, bands }: Scene,
  key: string,
): ReadonlySet<string> {
  const node = nodes.find((one) => one.key === key);
  const frame = bands.find(
    (one) => one.main && (one.key === key || (node && isInside(node, one))),
  );
  if (!frame) return new Set(node ? [key] : []);
  return new Set([
    ...bands.filter((one) => holds(frame, one)).map((one) => one.key),
    ...nodes.filter((one) => isInside(one, frame)).map((one) => one.key),
  ]);
}

/** Число на линии и то, что она соединяет. */
export interface Count {
  readonly key: string;
  readonly from: string;
  readonly to: string;
}

/** Числа на линиях того, что едет: их место зависит от обоих концов. */
export function countsOf(
  { edges }: Scene,
  carried: ReadonlySet<string>,
): readonly Count[] {
  return edges.flatMap(({ from, to: key, grip }) => {
    if (grip !== key) return [];
    const to = edges.find((one) => one.from === key)?.to;
    if (!to || !(carried.has(from) || carried.has(to))) return [];
    return [{ key, from, to }];
  });
}

type Ends = readonly [Area, Area];

/** Всё, на что число ложиться не должно: рамки-предметы и карточки вне их. */
export function solidsOf({ nodes, bands, edges }: Scene): readonly string[] {
  const frames = bands.filter((one) => one.main);
  const counts = new Set(edges.map((one) => one.grip));
  const loose = nodes.filter(
    (one) => !counts.has(one.key) && !frames.some((b) => isInside(one, b)),
  );
  return [...frames, ...loose].map((one) => one.key);
}

/** Доли отступа от середины просвета: первая, при которой числу ничто не мешает. */
const LEANS = [1, 0.75, 0.5, 0.25, 0];

/**
 * Где число, когда концы линии уехали: на том же отступе от середины просвета
 * между ними, а если место занято — ближе к середине. `x`, `y` в `Area` — центр.
 */
export function countAt(
  count: Area,
  before: Ends,
  now: Ends,
  solids: readonly Area[],
): Point {
  const old = gapOf(...before);
  const gap = gapOf(...now);
  const spots = LEANS.map(
    (lean): Point => [
      gap[0] + (count.x - old[0]) * lean,
      gap[1] + (count.y - old[1]) * lean,
    ],
  );
  const isFree = ([x, y]: Point): boolean =>
    solids.every((solid) => !touches({ ...count, x, y }, solid));
  return spots.find(isFree) ?? gap;
}

/** Середина просвета между двумя прямоугольниками; внахлёст — их общей части. */
function gapOf(a: Area, b: Area): Point {
  const middle = (p: number, pw: number, q: number, qw: number): number =>
    (Math.max(p - pw / 2, q - qw / 2) + Math.min(p + pw / 2, q + qw / 2)) / 2;
  return [middle(a.x, a.w, b.x, b.w), middle(a.y, a.h, b.y, b.h)];
}

function touches(a: Area, b: Area): boolean {
  return (
    Math.abs(a.x - b.x) < (a.w + b.w) / 2 &&
    Math.abs(a.y - b.y) < (a.h + b.h) / 2
  );
}

/** Рамка целиком внутри другой либо она сама. */
function holds(outer: Band, { x, y, w, h }: Band): boolean {
  return (
    x >= outer.x &&
    y >= outer.y &&
    x + w <= outer.x + outer.w &&
    y + h <= outer.y + outer.h
  );
}
