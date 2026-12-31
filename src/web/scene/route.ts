import { between, clamp, rounded, sample, trim } from './curves';
import type { Frame, Placing } from './live.types';
import type { Point, SceneEdge } from './scene.types';

function isRound(node: Placing['node']): boolean {
  return node.shape === 'hub' || node.shape === 'planet';
}

/** Точки линии между узлами там, где они сейчас. */
export function route(
  edge: SceneEdge,
  from: Placing,
  to: Placing,
): readonly Point[] {
  const a = from.now;
  const b = to.now;
  if (isLoose(edge, from, to)) return facing(a, b);
  if (edge.style === 'lane' && edge.points) {
    return rounded(stopsOf(edge, from, to), 12);
  }
  if (edge.style === 'bend') return bend(a, b, edge.bend ?? 0);
  return edge.points ? through(from, to, edge.points) : flow(from, to);
}

/** Углы ломаной там, где сейчас её узлы. */
export function stopsOf(
  edge: SceneEdge,
  from: Placing,
  to: Placing,
): readonly Point[] {
  if (isLoose(edge, from, to)) return facing(from.now, to.now);
  return follow(edge.points ?? [], shift(from), shift(to));
}

/**
 * Линию между рамками с числом посередине перетаскивание прокладывает заново:
 * старые углы завели бы её под карточки.
 */
function isLoose(edge: SceneEdge, from: Placing, to: Placing): boolean {
  return (
    edge.grip !== undefined &&
    [...shift(from), ...shift(to)].some((d) => d !== 0)
  );
}

/** Просвет между линией и тем, куда она пришла: место острию стрелки. */
const TIP = 2;

/** Во сколько раз просвет сбоку может быть уже просвета по высоте. */
const SIDEWAYS = 3;

/** Кривая между гранями, которые смотрят друг на друга. */
function facing(a: Frame, b: Frame): Point[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const across = Math.abs(dx) - (a.w + b.w) / 2;
  const down = Math.abs(dy) - (a.h + b.h) / 2;
  // Карта читается вбок: сверху линия входит, только если сбоку ей тесно.
  const isFlat = across >= (across > 0 ? down / SIDEWAYS : down);
  if (isFlat) {
    const dir = Math.sign(dx) || 1;
    const start: Point = [a.x + (dir * a.w) / 2, a.y + lean(dy, a.h)];
    const end: Point = [b.x - dir * (b.w / 2 + TIP), b.y - lean(dy, b.h)];
    const middle = (start[0] + end[0]) / 2;
    return sample(start, [middle, start[1]], [middle, end[1]], end);
  }
  const dir = Math.sign(dy);
  const start: Point = [a.x + lean(dx, a.w), a.y + (dir * a.h) / 2];
  const end: Point = [b.x - lean(dx, b.w), b.y - dir * (b.h / 2 + TIP)];
  const middle = (start[1] + end[1]) / 2;
  return sample(start, [start[0], middle], [end[0], middle], end);
}

/** Место на грани — в сторону другого конца, но не до угла: линии расходятся. */
function lean(to: number, side: number): number {
  return (to * side * 0.4) / (Math.abs(to) + side / 2);
}

/** Насколько узел сейчас не на своём месте в сцене. */
function shift({ node, now }: Placing): Point {
  return [now.x - node.x, now.y - node.y];
}

/**
 * Ломаная за сдвинутыми концами. Прямоугольная остаётся прямоугольной: угол у
 * конца едет поперёк своего отрезка, середина стоит, пока узел до неё не
 * дотащили, — дальше отодвигается. Плавная тянется вся.
 */
export function follow(
  points: readonly Point[],
  a: Point,
  b: Point,
): readonly Point[] {
  if (points.length < 2 || [...a, ...b].every((d) => d === 0)) return points;
  const stops = points.length === 2 ? withMiddle(points) : points;
  const last = stops.length - 1;
  if (!isSquare(stops)) {
    return stops.map(([x, y], i): Point => {
      const [dx, dy] = between(a, b, i / last);
      return [x + dx, y + dy];
    });
  }
  const start = pull(stops[0], stops[1], a);
  const end = pull(stops[last], stops[last - 1], b);
  // У линии с одним углом отодвигать нечего: за углом сразу другой узел.
  const push = last > 2 ? [start.push, end.push] : [NONE, NONE];
  return stops.map((stop, i): Point => {
    if (i === 0) return sum(stop, a);
    if (i === last) return sum(stop, b);
    return sum(
      stop,
      i === 1 ? start.across : NONE,
      i === last - 1 ? end.across : NONE,
      i <= 2 ? (push[0] ?? NONE) : NONE,
      i >= last - 2 ? (push[1] ?? NONE) : NONE,
    );
  });
}

const NONE: Point = [0, 0];

/** Короче этого крайний отрезок не бывает: стрелке нужно место. */
const LEAST = 14;

function sum(...points: readonly Point[]): Point {
  return points.reduce(([x, y], [dx, dy]): Point => [x + dx, y + dy], NONE);
}

/**
 * Как угол едет за узлом: `across` — поперёк крайнего отрезка, `push` — вдоль
 * него, когда узел дотащили до угла.
 */
function pull(
  end: Point = NONE,
  corner: Point = NONE,
  [dx, dy]: Point,
): { across: Point; push: Point } {
  const isFlat = end[1] === corner[1];
  const length = isFlat ? end[0] - corner[0] : end[1] - corner[1];
  const least = Math.min(LEAST, Math.abs(length));
  const left = Math.abs(length) + Math.sign(length) * (isFlat ? dx : dy);
  const push = Math.sign(length) * Math.min(0, left - least);
  return isFlat
    ? { across: [0, dy], push: [push, 0] }
    : { across: [dx, 0], push: [0, push] };
}

/** Прямой в две точки нужен излом посередине: иначе она пойдёт наискось. */
function withMiddle(points: readonly Point[]): readonly Point[] {
  const [start = NONE, end = NONE] = points;
  const middle = between(start, end, 0.5);
  return [start, middle, middle, end];
}

function isSquare(points: readonly Point[]): boolean {
  return points
    .slice(1)
    .every((q, i) => q[0] === points[i]?.[0] || q[1] === points[i]?.[1]);
}

function bend(a: Frame, b: Frame, lean: number): readonly Point[] {
  const start: Point = [a.x, a.y];
  const end: Point = [b.x, b.y];
  const top: Point = [
    (a.x + b.x) / 2 - (b.y - a.y) * lean,
    (a.y + b.y) / 2 + (b.x - a.x) * lean,
  ];
  const line = sample(
    start,
    between(start, top, 0.67),
    between(end, top, 0.67),
    end,
    48,
  );
  return trim(line, a, b);
}

/** Из грани в грань через места в чужих колонках. */
function through(from: Placing, to: Placing, via: readonly Point[]): Point[] {
  const first = via[0];
  const last = via.at(-1);
  if (!first || !last) return flow(from, to);
  const dir = first[0] >= from.now.x ? 1 : -1;
  const start: Point = [from.now.x + (dir * from.now.w) / 2, from.now.y];
  const back = to.now.x >= last[0] ? 1 : -1;
  const end: Point = [to.now.x - back * (to.now.w / 2 + 2), to.now.y];
  // Скобка: узлы одной колонки, линия выходит и входит с одной стороны.
  if (via.length === 2 && first[0] === last[0]) {
    return rounded([start, first, last, end], 12);
  }
  const stops = [start, ...via, end];
  return stops.slice(1).flatMap((q, i) => {
    const p = stops[i] ?? q;
    return p[1] === q[1] ? [p, q] : curve(p, q, 0);
  });
}

function curve(start: Point, end: Point, least: number): Point[] {
  const dir = end[0] >= start[0] ? 1 : -1;
  const reach = Math.max(least, Math.abs(end[0] - start[0]) * 0.5);
  return sample(
    start,
    [start[0] + dir * reach, start[1]],
    [end[0] - dir * reach, end[1]],
    end,
  );
}

function flow(from: Placing, to: Placing): Point[] {
  const a = from.now;
  const b = to.now;
  const dir = b.x >= a.x ? 1 : -1;
  const half = (node: Placing['node'], f: Frame): number =>
    isRound(node) ? Math.min(f.w, f.h) / 2 : f.w / 2;
  const start: Point = [a.x + dir * half(from.node, a), a.y];
  const r = half(to.node, b) + 2;
  // В круг линии входят веером, а не в одну точку.
  const lean = isRound(to.node) ? clamp((a.y - b.y) / 380, -1, 1) * 1.15 : 0;
  const end: Point = [b.x - dir * r * Math.cos(lean), b.y + r * Math.sin(lean)];
  return curve(start, end, 30);
}
