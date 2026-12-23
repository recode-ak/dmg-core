import { describe, expect, test } from 'bun:test';
import { along, clamp, ease, rounded, sample, trim } from './curves';
import type { Live } from './live.types';
import { route } from './route';
import type { Point, SceneEdge, SceneNode } from './scene.types';

const live = (x: number, y: number, shape: SceneNode['shape'] = 'card') => {
  const now = { x, y, w: 100, h: 40, a: 1 };
  const node: SceneNode = {
    key: 'n',
    ...now,
    shape,
    role: 'plain',
    title: '',
  };
  return { node, from: now, to: now, now, leaving: false, kept: false } as Live;
};
const line = (more: Partial<SceneEdge> = {}): SceneEdge => ({
  key: 'e',
  from: 'a',
  to: 'b',
  role: 'plain',
  style: 'side',
  ...more,
});
const ends = (points: readonly Point[]) => [points[0], points.at(-1)];

describe('кривые', () => {
  test('ход перелёта начинается и кончается ровно, доля не выходит за 0…1', () => {
    expect([ease(0), ease(0.5), ease(1)]).toEqual([0, 0.5, 1]);
    expect([clamp(-1), clamp(0.3), clamp(7), clamp(7, 2, 5)]).toEqual([
      0, 0.3, 1, 5,
    ]);
  });

  test('кривая проходит через свои концы', () => {
    const points = sample([0, 0], [10, 0], [20, 30], [30, 30], 6);
    expect(points).toHaveLength(7);
    expect(ends(points)).toEqual([
      [0, 0],
      [30, 30],
    ]);
  });

  test('место на ломаной — по длине, а не по числу точек', () => {
    const points: Point[] = [
      [0, 0],
      [10, 0],
      [10, 90],
    ];
    expect(along(points, 0)).toEqual([0, 0]);
    expect(along(points, 0.5)).toEqual([10, 40]);
    expect(along(points, 1)).toEqual([10, 90]);
    expect(along([], 0.5)).toEqual([0, 0]);
    expect(along([[3, 4]], 0.5)).toEqual([3, 4]);
  });

  test('скруглённый угол остаётся внутри ломаной, короткий отрезок не ломает её', () => {
    const points = rounded(
      [
        [0, 0],
        [100, 0],
        [100, 6],
      ],
      12,
    );
    expect(ends(points)).toEqual([
      [0, 0],
      [100, 6],
    ]);
    for (const [x, y] of points) {
      expect(x).toBeLessThanOrEqual(100);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(6);
    }
  });

  test('спрятанное под узлами срезано; узлы внахлёст — линия как есть', () => {
    const at = (x: number) => ({ x, y: 0, w: 20, h: 20, a: 1 });
    const points = Array.from({ length: 11 }, (_, i): Point => [i * 10, 0]);
    expect(ends(trim(points, at(0), at(100)))).toEqual([
      [10, 0],
      [80, 0],
    ]);
    expect(trim(points, at(50), { ...at(50), w: 200 })).toBe(points);
  });
});

describe('линия между узлами', () => {
  test('выходит из боковой грани и входит в обращённую к ней', () => {
    expect(ends(route(line(), live(0, 0), live(300, 80)))).toEqual([
      [50, 0],
      [248, 80],
    ]);
    expect(ends(route(line(), live(300, 0), live(0, 80)))).toEqual([
      [250, 0],
      [52, 80],
    ]);
  });

  test('места обхода — на линии, концы — на гранях', () => {
    const via: Point[] = [
      [200, 150],
      [320, 150],
    ];
    const points = route(line({ points: via }), live(0, 0), live(500, 0));
    expect(ends(points)).toEqual([
      [50, 0],
      [448, 0],
    ]);
    for (const place of via) expect(points).toContainEqual(place);
  });

  test('узлы одной колонки — скобкой: вышла и вошла с одной стороны', () => {
    const via: Point[] = [
      [90, 0],
      [90, 100],
    ];
    const points = route(line({ points: via }), live(0, 0), live(0, 100));
    expect(ends(points)).toEqual([
      [50, 0],
      [52, 100],
    ]);
    for (const [x] of points) expect(x).toBeGreaterThanOrEqual(50);
  });

  test('в круг линии входят по его краю, веером', () => {
    const hub = live(300, 0, 'hub');
    const tops = [-200, 0, 200].map((y) => {
      const end = route(line(), live(0, y), hub).at(-1) ?? [0, 0];
      expect(Math.hypot(end[0] - 300, end[1])).toBeCloseTo(22);
      return end[1];
    });
    expect(tops).toEqual(tops.toSorted((a, b) => a - b));
    expect(new Set(tops).size).toBe(3);
  });

  test('дуга выгнута на свою сторону', () => {
    const middle = (bend: number): number => {
      const points = route(
        line({ style: 'bend', bend }),
        live(0, 0),
        live(400, 0),
      );
      return along(points, 0.5)[1];
    };
    expect(middle(0.2)).toBeGreaterThan(5);
    expect(middle(-0.2)).toBeLessThan(-5);
  });
});
