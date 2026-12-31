import { describe, expect, test } from 'bun:test';
import {
  boundsOf,
  type Fitting,
  fitted,
  held,
  reached,
  zoomed,
} from './camera';
import type { Camera } from './live.types';
import type { Scene, SceneNode } from './scene.types';

const node = (key: string, x: number, y: number, more = {}): SceneNode => ({
  key,
  x,
  y,
  w: 100,
  h: 40,
  shape: 'card',
  role: 'plain',
  title: key,
  ...more,
});
const sceneOf = (nodes: SceneNode[], more: Partial<Scene> = {}): Scene => ({
  nodes,
  edges: [],
  bands: [],
  trace: 'near',
  ...more,
});
const fit = (scene: Scene, more: Partial<Fitting> = {}): Camera => {
  const camera = fitted({
    scene,
    size: { w: 1000, h: 600 },
    insets: { left: 0, right: 0, top: 60, bottom: 44 },
    whole: false,
    ...more,
  });
  if (!camera) throw new Error('Камера не встала');
  return camera;
};
const onScreen = ({ x, y, k }: Camera, at: { x: number; y: number }) => ({
  x: at.x * k + x,
  y: at.y * k + y,
});

describe('границы сцены', () => {
  test('узлы, рамки и места обхода линий; пустая сцена границ не имеет', () => {
    const scene = sceneOf([node('a', 0, 0), node('b', 300, 0)], {
      bands: [
        { key: 'box', kind: 'box', title: '', x: -80, y: -60, w: 100, h: 50 },
      ],
      edges: [
        {
          key: 'a>b',
          from: 'a',
          to: 'b',
          role: 'plain',
          style: 'side',
          points: [[150, 200]],
        },
      ],
    });
    expect(boundsOf(scene)).toEqual({ x: -80, y: -60, w: 430, h: 260 });
    expect(boundsOf(sceneOf([]))).toBeUndefined();
    expect(boundsOf(scene, new Set(['нет']))).toBeUndefined();
  });

  test('названные ключи — с полем вокруг, у планеты — с подписью', () => {
    const scene = sceneOf([
      node('a', 0, 0, { shape: 'planet' }),
      node('b', 900, 0),
    ]);
    expect(boundsOf(scene, new Set(['a']))).toEqual({
      x: -94,
      y: -64,
      w: 188,
      h: 164,
    });
  });
});

describe('камера на сцене', () => {
  test('помещается — сцена целиком, посередине свободного места', () => {
    const scene = sceneOf([node('a', 0, 0), node('b', 800, 300)]);
    const camera = fit(scene);
    const a = onScreen(camera, { x: -50, y: -20 });
    const b = onScreen(camera, { x: 850, y: 320 });
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.y).toBeGreaterThanOrEqual(60);
    expect(b.x).toBeLessThanOrEqual(1000);
    expect(b.y).toBeLessThanOrEqual(600 - 44);
    expect(a.x + b.x).toBeCloseTo(1000);
  });

  test('не помещается — текст не мельче 11 px, в кадре главный узел; целиком — по просьбе', () => {
    const far = node('главный', 9000, 9000, { sub: 'мелкий текст' });
    const scene = sceneOf([node('a', 0, 0), far], { focus: 'главный' });
    const camera = fit(scene);
    expect(13 * camera.k).toBeGreaterThanOrEqual(11);
    const at = onScreen(camera, far);
    expect(at.x).toBeGreaterThan(0);
    expect(at.x).toBeLessThan(1000);
    expect(at.y).toBeGreaterThan(60);
    expect(at.y).toBeLessThan(556);
    expect(fit(scene, { whole: true }).k).toBeLessThan(camera.k);
  });

  test('кадр показа: всё освещённое, пока крупно, иначе — только новое', () => {
    const shotOf = (far: number) => {
      const scene = sceneOf([node('a', 0, 0), node('b', far, 0)]);
      const lit = { nodes: new Set(['a', 'b']), edges: new Set<string>() };
      const shot = { lit, frame: new Set(['a']) };
      return onScreen(fit(scene, { shot, whole: true }), { x: far, y: 0 }).x;
    };
    expect(shotOf(400)).toBeLessThan(1000);
    expect(shotOf(4000)).toBeGreaterThan(1000);
  });

  test('без узлов и без места камере встать негде', () => {
    const rest = {
      insets: { left: 0, right: 0, top: 0, bottom: 0 },
      whole: false,
    };
    const size = { w: 1000, h: 600 };
    expect(fitted({ scene: sceneOf([]), size, ...rest })).toBeUndefined();
    const scene = sceneOf([node('a', 0, 0)]);
    expect(fitted({ scene, size: { w: 0, h: 0 }, ...rest })).toBeUndefined();
  });

  test('приближение держит место под указателем и не выходит за пределы', () => {
    const from = { x: 40, y: -20, k: 1 };
    const to = zoomed(from, 1.5, { x: 300, y: 200 });
    expect(to.k).toBe(1.5);
    expect(onScreen(to, { x: 260, y: 220 })).toEqual({ x: 300, y: 200 });
    expect(zoomed(from, 100, { x: 0, y: 0 }).k).toBe(3);
    expect(zoomed(from, 0.001, { x: 0, y: 0 }).k).toBe(0.2);
  });

  test('как ни тащи, часть рисунка остаётся на экране; на месте камера не дёргается', () => {
    const scene = sceneOf([node('a', 0, 0), node('b', 900, 700)]);
    const { size, insets } = {
      size: { w: 1000, h: 600 },
      insets: { left: 0, right: 0, top: 60, bottom: 44 },
    };
    const here = { x: 100, y: 100, k: 1 };
    expect(held(here, scene, { size, insets })).toEqual(here);
    for (const far of [-9000, 9000]) {
      const camera = held({ x: far, y: far, k: 1 }, scene, { size, insets });
      const from = onScreen(camera, { x: -50, y: -20 });
      const to = onScreen(camera, { x: 950, y: 720 });
      expect(Math.min(to.x, size.w) - Math.max(from.x, 0)).toBeGreaterThan(99);
      expect(Math.min(to.y, 556) - Math.max(from.y, 60)).toBeGreaterThan(99);
    }
  });

  test('до названного места — наименьший сдвиг; видно — камера стоит', () => {
    const at = {
      size: { w: 1000, h: 600 },
      insets: { left: 0, right: 0, top: 60, bottom: 44 },
    };
    const from = { x: 0, y: 0, k: 1 };
    expect(reached(from, { x: 300, y: 200, w: 100, h: 40 }, at)).toEqual(from);
    const below = reached(from, { x: 300, y: 900, w: 100, h: 40 }, at);
    expect(below.x).toBe(0);
    const bottom = onScreen(below, { x: 400, y: 940 }).y;
    expect(bottom).toBeLessThanOrEqual(556);
    expect(bottom).toBeGreaterThan(500);
    const left = reached(from, { x: -500, y: 200, w: 100, h: 40 }, at);
    expect(onScreen(left, { x: -500, y: 200 }).x).toBeGreaterThanOrEqual(0);
    // Больше кадра — виден левый верхний угол.
    const huge = reached(from, { x: 50, y: 700, w: 3000, h: 3000 }, at);
    expect(onScreen(huge, { x: 50, y: 700 }).y).toBeGreaterThanOrEqual(60);
    expect(onScreen(huge, { x: 50, y: 700 }).y).toBeLessThan(150);
  });
});
