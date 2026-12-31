import { describe, expect, test } from 'bun:test';
import { carriedWith } from './carry';
import type { Band, Scene, SceneNode } from './scene.types';

const node = (key: string, x: number, y: number): SceneNode => ({
  ...{ key, x, y, w: 40, h: 20 },
  ...{ shape: 'card', role: 'plain', title: key },
});
const band = (
  key: string,
  [x, y, w, h]: readonly [number, number, number, number],
  main = false,
): Band => ({
  ...{ key, x, y, w, h, title: key },
  ...(main ? { kind: 'box', main } : { kind: 'lane' }),
});
const line = (from: string, to: string) => ({
  ...{ key: `${from}>${to}`, from, to },
  ...{ role: 'plain' as const, style: 'lane' as const },
});

/** Две рамки, число на линии между ними; третья рамка и карточка — в полосе. */
const scene: Scene = {
  nodes: [
    node('a1', 50, 60),
    node('b1', 350, 60),
    node('count', 200, 50),
    node('c1', 50, 260),
    node('lone', 200, 260),
  ],
  bands: [
    band('a', [0, 0, 100, 100], true),
    band('a:0', [10, 30, 80, 60]),
    band('b', [300, 0, 100, 100], true),
    band('row', [0, 200, 400, 100]),
    band('c', [10, 230, 80, 60], true),
  ],
  edges: [line('a', 'count'), line('count', 'b')],
  trace: 'near',
};
const carried = (key: string) => Object.fromEntries(carriedWith(scene, key));

describe('что едет вместе с рамкой', () => {
  test('рамка — со всем, что внутри; число на линии — на полпути', () => {
    expect(carried('a')).toEqual({ a: 1, 'a:0': 1, a1: 1, count: 0.5 });
    expect(carried('b')).toEqual({ b: 1, b1: 1, count: 0.5 });
  });

  test('за карточку внутри едет вся её рамка', () => {
    expect(carried('a1')).toEqual(carried('a'));
  });

  test('рамка внутри полосы едет без полосы и соседей', () => {
    expect(carried('c1')).toEqual({ c: 1, c1: 1 });
  });

  test('узел вне рамок и чужой ключ — сами по себе', () => {
    expect(carried('lone')).toEqual({ lone: 1 });
    expect(carried('count')).toEqual({ count: 1 });
    expect(carried('row')).toEqual({});
    expect(carried('gone')).toEqual({});
  });
});
