import type { Point, SceneEdge, SceneNode } from '../../scene/scene.types';
import { between, clamp, rounded, sample, trim } from './curves';
import type { Frame, Live } from './live.types';

function isRound(node: SceneNode): boolean {
  return node.shape === 'hub' || node.shape === 'planet';
}

/** Точки линии между узлами там, где они сейчас. */
export function route(edge: SceneEdge, from: Live, to: Live): readonly Point[] {
  const a = from.now;
  const b = to.now;
  if (edge.style === 'lane' && edge.points) return rounded(edge.points, 12);
  if (edge.style === 'bend') return bend(a, b, edge.bend ?? 0);
  return edge.points ? through(from, to, edge.points) : flow(from, to);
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
function through(from: Live, to: Live, via: readonly Point[]): Point[] {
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

function flow(from: Live, to: Live): Point[] {
  const a = from.now;
  const b = to.now;
  const dir = b.x >= a.x ? 1 : -1;
  const half = (node: SceneNode, f: Frame): number =>
    isRound(node) ? Math.min(f.w, f.h) / 2 : f.w / 2;
  const start: Point = [a.x + dir * half(from.node, a), a.y];
  const r = half(to.node, b) + 2;
  // В круг линии входят веером, а не в одну точку.
  const lean = isRound(to.node) ? clamp((a.y - b.y) / 380, -1, 1) * 1.15 : 0;
  const end: Point = [b.x - dir * r * Math.cos(lean), b.y + r * Math.sin(lean)];
  return curve(start, end, 30);
}
