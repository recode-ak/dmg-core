import { describe, expect, test } from 'bun:test';
import { passages } from './passages';
import type { Point } from './scene.types';
import { type Spot, trunks } from './trunks';

const box = (key: string, rank: number) => ({ key, rank, w: 100, h: 40 });
const spot = (key: string, x: number, y: number): Spot => ({
  key,
  x,
  y,
  w: 100,
  h: 40,
});

/** Отрезки ломаной не заходят внутрь прямоугольника. */
function misses(points: readonly Point[], s: Spot): boolean {
  return points.slice(1).every((q, i) => {
    const p = points[i] ?? q;
    const [l, r] = [Math.min(p[0], q[0]), Math.max(p[0], q[0])];
    const [t, b] = [Math.min(p[1], q[1]), Math.max(p[1], q[1])];
    return (
      r <= s.x - s.w / 2 ||
      l >= s.x + s.w / 2 ||
      b <= s.y - s.h / 2 ||
      t >= s.y + s.h / 2
    );
  });
}

describe('линии обходят чужие узлы', () => {
  test('через чужую колонку — по своему месту, вперёд и назад', () => {
    const boxes = [box('a', 0), box('b', 1), box('c', 1), box('d', 2)];
    const { at, via } = passages(
      boxes,
      [
        { from: 'a', to: 'b' },
        { from: 'a', to: 'c' },
        { from: 'a', to: 'd' },
        { from: 'd', to: 'a' },
      ],
      { gapX: 40, gapY: 14 },
    );
    for (const key of ['a>d', 'd>a']) {
      const points = via.get(key) ?? [];
      expect(points).toHaveLength(2);
      for (const other of ['b', 'c']) {
        const { x, y } = at.get(other) ?? { x: 0, y: 0 };
        expect(misses(points, spot(other, x, y))).toBe(true);
      }
    }
    expect(via.has('a>b')).toBe(false);
  });

  test('соседи по колонке соединяются скобкой сбоку от неё', () => {
    const { at, via } = passages(
      [box('a', 0), box('b', 0)],
      [{ from: 'a', to: 'b' }],
      { gapX: 40, gapY: 14 },
    );
    const right = (at.get('a')?.x ?? 0) + 50;
    expect(via.get('a>b')?.every(([x]) => x > right)).toBe(true);
  });

  test('к полосе снизу и сверху — между колонками и между узлами рядов', () => {
    const column = [spot('a', 0, 0), spot('b', 0, 60), spot('c', 0, 120)];
    for (const dir of [1, -1] as const) {
      const border = dir === 1 ? 140 : -20;
      const rows = [
        [spot('x', 0, border + dir * 60), spot('y', 130, border + dir * 60)],
        [spot('z', 0, border + dir * 120)],
      ];
      const lines = trunks(
        column.flatMap((from) =>
          rows.flat().map((to) => ({ from, to, edge: 50 })),
        ),
        { rows, border, dir },
      );
      expect(lines.size).toBe(9);
      for (const [key, points] of lines) {
        const others = [...column, ...rows.flat()].filter(
          (s) => !key.split('>').includes(s.key),
        );
        for (const s of others)
          expect([key, s.key, misses(points, s)]).toEqual([key, s.key, true]);
      }
    }
  });
});
