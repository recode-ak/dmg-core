import type { Frame } from './live.types';
import type { Point } from './scene.types';

export function ease(t: number): number {
  return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
}

export function clamp(t: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, t));
}

export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function between(a: Point, b: Point, t: number): Point {
  return [mix(a[0], b[0], t), mix(a[1], b[1], t)];
}

/** Кривая Безье точками. */
export function sample(
  a: Point,
  b: Point,
  c: Point,
  d: Point,
  n = 30,
): Point[] {
  return Array.from({ length: n + 1 }, (_, i): Point => {
    const t = i / n;
    const u = 1 - t;
    const at = (axis: 0 | 1): number =>
      u ** 3 * a[axis] +
      3 * u * u * t * b[axis] +
      3 * u * t * t * c[axis] +
      t ** 3 * d[axis];
    return [at(0), at(1)];
  });
}

/** Срезает части линии, скрытые под узлами на концах. */
export function trim(
  points: readonly Point[],
  a: Frame,
  b: Frame,
): readonly Point[] {
  const inside = ([x, y]: Point, f: Frame, pad: number): boolean =>
    Math.abs(x - f.x) < f.w / 2 + pad && Math.abs(y - f.y) < f.h / 2 + pad;
  const visible = points.filter((p) => !inside(p, a, 0) && !inside(p, b, 3));
  return visible.length > 2 ? visible : points;
}

/** Точка линии на доле её длины. */
export function along(points: readonly Point[], at: number): Point {
  const steps = points.slice(1).map((q, i) => {
    const p = points[i] ?? q;
    return { p, q, length: Math.hypot(q[0] - p[0], q[1] - p[1]) };
  });
  let left = steps.reduce((sum, step) => sum + step.length, 0) * at;
  for (const { p, q, length } of steps) {
    if (left <= length && length > 0) return between(p, q, left / length);
    left -= length;
  }
  return points.at(-1) ?? [0, 0];
}

/** Насколько точка далека от линии. */
export function away([x, y]: Point, points: readonly Point[]): number {
  const gaps = points.map((p, i) => {
    const q = points[i + 1] ?? p;
    const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
    const t = ((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy || 1);
    const [nx, ny] = between(p, q, clamp(t));
    return Math.hypot(nx - x, ny - y);
  });
  return Math.min(...gaps);
}

/** Ломаная со скруглёнными углами. */
export function rounded(points: readonly Point[], radius: number): Point[] {
  return points.flatMap((p, i) => {
    const prev = points[i - 1];
    const next = points[i + 1];
    if (!prev || !next) return [p];
    const cut = (q: Point): Point => {
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      return between(p, q, Math.min(radius, d / 2) / d);
    };
    const s = cut(prev);
    const e = cut(next);
    return sample(s, between(s, p, 0.6), between(e, p, 0.6), e, 6);
  });
}
