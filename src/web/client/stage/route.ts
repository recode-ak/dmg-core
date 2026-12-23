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
  if (edge.style === 'drop') return drop(a, b);
  return flow(from, to);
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

function drop(a: Frame, b: Frame): Point[] {
  const dir = b.y > a.y ? 1 : -1;
  const straight = Math.abs(b.x - a.x) < 2;
  const start: Point = [
    straight ? a.x : a.x + a.w / 2 - 14,
    a.y + (dir * a.h) / 2,
  ];
  const end: Point = [b.x, b.y - (dir * b.h) / 2 - dir * 2];
  const reach = Math.max(24, Math.abs(end[1] - start[1]) * 0.5);
  return sample(
    start,
    [start[0], start[1] + dir * reach],
    [end[0], end[1] - dir * reach],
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
  const reach = Math.max(30, Math.abs(end[0] - start[0]) * 0.5);
  return sample(
    start,
    [start[0] + dir * reach, start[1]],
    [end[0] - dir * reach, end[1]],
    end,
  );
}
