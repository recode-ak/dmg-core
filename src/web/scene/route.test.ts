import { describe, expect, test } from 'bun:test';
import { along, clamp, ease, rounded, sample, trim } from './curves';
import type { Live } from './live.types';
import { follow, route, stopsOf } from './route';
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

  describe('линия с числом, у которой сдвинули конец', () => {
    const points: Point[] = [
      [50, 0],
      [150, 0],
      [150, 100],
      [250, 100],
    ];
    const edge = line({ style: 'lane', points, grip: 'count' });
    const moved = (x: number, y: number) => {
      const at = live(300, 100);
      return { ...at, now: { ...at.now, x, y } };
    };
    const drawn = (x: number, y: number) =>
      route(edge, live(0, 0), moved(x, y));

    test('никто не сдвинут — по своим углам', () => {
      expect(stopsOf(edge, live(0, 0), moved(300, 100))).toEqual(points);
    });

    test('идёт между гранями, которые смотрят друг на друга', () => {
      expect(ends(drawn(300, 0))).toEqual([
        [50, 0],
        [248, 0],
      ]);
      expect(ends(drawn(-300, 0))).toEqual([
        [-50, 0],
        [-248, 0],
      ]);
      expect(ends(drawn(0, 200))).toEqual([
        [0, 20],
        [0, 178],
      ]);
      expect(ends(drawn(0, -200))).toEqual([
        [0, -20],
        [0, -178],
      ]);
    });

    test('сбоку, пока там не тесно, иначе — сверху или снизу', () => {
      expect(drawn(122, 100)[0]?.[0]).toBe(50);
      expect(drawn(117, 100)[0]?.[1]).toBe(20);
    });

    test('место на грани тянется к другому концу, но не за угол', () => {
      const [start, end] = ends(drawn(900, 300));
      expect(start?.[1]).toBeCloseTo(15, 1);
      expect(end?.[1]).toBeCloseTo(285, 1);
      expect(drawn(900, -300)[0]?.[1]).toBeCloseTo(-15, 1);
      const [top, bottom] = ends(drawn(100, 900));
      expect(top?.[0]).toBeCloseTo(26.7, 1);
      expect(bottom?.[0]).toBeCloseTo(73.3, 1);
    });

    test('кривая не выходит за свои концы и перегибается посередине', () => {
      for (const [x, y] of [
        [900, 300],
        [-900, 300],
        [100, 900],
        [100, -900],
      ] as const) {
        const points = drawn(x, y);
        const steps = points
          .slice(1)
          .map((q, i) => [
            q[0] - (points[i]?.[0] ?? 0),
            q[1] - (points[i]?.[1] ?? 0),
          ]);
        for (const [dx = 0, dy = 0] of steps) {
          expect(dx * Math.sign(x)).toBeGreaterThanOrEqual(-1e-9);
          expect(dy * Math.sign(y)).toBeGreaterThanOrEqual(-1e-9);
        }
        const [start = [0, 0], end = [0, 0]] = ends(points);
        const middle = points[(points.length - 1) / 2];
        expect(middle?.[0]).toBeCloseTo((start[0] + end[0]) / 2, 5);
        expect(middle?.[1]).toBeCloseTo((start[1] + end[1]) / 2, 5);
      }
    });

    test('углы для просвета под линией — те же точки', () => {
      const at = [live(0, 0), moved(-300, 40)] as const;
      expect(stopsOf(edge, ...at)).toEqual(route(edge, ...at));
    });

    test('без числа линия тянется за узлом по-прежнему', () => {
      const at = [live(0, 0), moved(300, 140)] as const;
      const plain = line({ style: 'lane', points });
      expect(stopsOf(plain, ...at)).toEqual(follow(points, [0, 0], [0, 40]));
    });
  });

  describe('ломаная идёт за узлом, который перетащили', () => {
    /** Узел сцены на своём месте; `dx`, `dy` — куда его утащили. */
    const dragged = (x: number, y: number, dx = 0, dy = 0): Live => {
      const { node, now, ...rest } = live(x, y);
      return { ...rest, node, now: { ...now, x: x + dx, y: y + dy } };
    };
    const lane = (points: readonly Point[]) =>
      line({ style: 'lane', points: [...points] });
    const isSquare = (points: readonly Point[]): boolean =>
      points
        .slice(1)
        .every((q, i) => q[0] === points[i]?.[0] || q[1] === points[i]?.[1]);
    const elbow: Point[] = [
      [50, 0],
      [100, 0],
      [100, 200],
      [250, 200],
    ];

    test('никто не сдвинут — точки те же', () => {
      expect(follow(elbow, [0, 0], [0, 0])).toEqual(elbow);
    });

    test('сдвинут конец — ствол на месте, ветка пришла к узлу', () => {
      expect(follow(elbow, [0, 0], [40, 70])).toEqual([
        [50, 0],
        [100, 0],
        [100, 270],
        [290, 270],
      ]);
    });

    test('сдвинуто начало — конец на месте', () => {
      expect(follow(elbow, [-30, -20], [0, 0])).toEqual([
        [20, -20],
        [100, -20],
        [100, 200],
        [250, 200],
      ]);
    });

    test('один угол и прямая в две точки остаются прямоугольными', () => {
      const corner: Point[] = [
        [0, 0],
        [0, 90],
        [60, 90],
      ];
      expect(follow(corner, [10, 5], [7, 30])).toEqual([
        [10, 5],
        [10, 120],
        [67, 120],
      ]);
      const straight = follow(
        [
          [0, 0],
          [0, 100],
        ],
        [0, 0],
        [40, 20],
      );
      expect(ends(straight)).toEqual([
        [0, 0],
        [40, 120],
      ]);
      expect(isSquare(straight)).toBe(true);
    });

    test('узел утащен за ствол — ствол отодвигается, вход с прежней стороны', () => {
      const points = follow(elbow, [0, 0], [-200, 40]);
      expect(points).toEqual([
        [50, 0],
        [36, 0],
        [36, 240],
        [50, 240],
      ]);
      const back = follow(elbow, [90, 0], [0, 0]);
      expect(back).toEqual([
        [140, 0],
        [154, 0],
        [154, 200],
        [250, 200],
      ]);
    });

    test('ствол отодвигается без скачка', () => {
      const stemAt = (dx: number) => follow(elbow, [0, 0], [dx, 0])[1]?.[0];
      expect([-100, -136, -137, -150].map(stemAt)).toEqual([100, 100, 99, 86]);
    });

    test('плавная линия тянется вся, без излома у конца', () => {
      const smooth: Point[] = [
        [0, 0],
        [10, 5],
        [20, 15],
        [30, 30],
      ];
      expect(follow(smooth, [0, 0], [30, 60])).toEqual([
        [0, 0],
        [20, 25],
        [40, 55],
        [60, 90],
      ]);
    });

    test('маршрут берёт сдвиг с узлов', () => {
      const points = route(lane(elbow), dragged(0, 0), dragged(300, 200, 5, 9));
      expect(ends(points)).toEqual([
        [50, 0],
        [255, 209],
      ]);
      expect(
        stopsOf(lane(elbow), dragged(0, 0), dragged(300, 200, 5, 9))[2],
      ).toEqual([100, 209]);
    });
  });
});
