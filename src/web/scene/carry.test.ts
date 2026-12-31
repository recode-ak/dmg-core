import { describe, expect, test } from 'bun:test';
import { carriedWith, countAt, countsOf, solidsOf } from './carry';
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
  ...{ key: `${from}>${to}`, from, to, grip: 'count' },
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
const carried = (key: string) => [...carriedWith(scene, key)].sort();

describe('что едет вместе с рамкой', () => {
  test('рамка — со всем, что внутри; за карточку внутри — она же', () => {
    expect(carried('a')).toEqual(['a', 'a1', 'a:0']);
    expect(carried('a1')).toEqual(carried('a'));
    expect(carried('b')).toEqual(['b', 'b1']);
  });

  test('рамка внутри полосы едет без полосы и соседей', () => {
    expect(carried('c1')).toEqual(['c', 'c1']);
  });

  test('узел вне рамок и чужой ключ — сами по себе', () => {
    expect(carried('lone')).toEqual(['lone']);
    expect(carried('count')).toEqual(['count']);
    expect(carried('row')).toEqual([]);
    expect(carried('gone')).toEqual([]);
  });
});

describe('число на линии', () => {
  const count = { key: 'count', from: 'a', to: 'b' };
  const of = (...keys: string[]) => countsOf(scene, new Set(keys));

  test('идёт за любым концом линии и ни за чем больше', () => {
    expect(of('a', 'a1')).toEqual([count]);
    expect(of('b')).toEqual([count]);
    expect(of('c', 'c1')).toEqual([]);
    expect(of('count')).toEqual([]);
  });

  test('узел на пути обычных линий числом не считается', () => {
    const edges = scene.edges.map(({ grip: _, ...edge }) => edge);
    expect(countsOf({ ...scene, edges }, new Set(['a']))).toEqual([]);
  });

  const box = (x: number, y: number, w = 100, h = 100) => ({ x, y, w, h });
  const chip = box(200, 50, 40, 20);
  const before = [box(50, 50), box(350, 50)] as const;
  const at = (
    x: number,
    y: number,
    from = chip,
    others: (typeof chip)[] = [],
  ) => {
    const now = [before[0], box(x, y)] as const;
    return countAt(from, before, now, [...now, ...others]);
  };

  test('никто не сдвинут — на месте, и с отступом тоже', () => {
    expect(at(350, 50)).toEqual([200, 50]);
    expect(at(350, 50, { ...chip, y: 90 })).toEqual([200, 90]);
  });

  test('держится середины просвета, где бы ни встала рамка', () => {
    expect(at(550, 50)).toEqual([300, 50]);
    expect(at(-350, 50)).toEqual([-150, 50]);
    expect(at(50, 350)).toEqual([50, 200]);
  });

  test('отступ сохраняется, а на рамку не заводит', () => {
    const low = { ...chip, y: 110 };
    expect(at(550, 50, low)).toEqual([300, 110]);
    expect(at(50, 200, low)).toEqual([50, 140]);
  });

  test('чужую рамку обходит тоже', () => {
    const low = { ...chip, y: 110 };
    expect(at(550, 50, low, [box(300, 165)])).toEqual([300, 95]);
    expect(at(550, 50, low, [box(369, 110, 100, 20)])).toEqual([300, 80]);
    expect(at(550, 50, low, [box(370, 110, 100, 20)])).toEqual([300, 110]);
  });

  test('мешают рамки и карточки вне их, а не сами числа', () => {
    expect(solidsOf(scene)).toEqual(['a', 'b', 'c', 'lone']);
  });

  test('рамки внахлёст — посередине общего', () => {
    expect(at(100, 50)).toEqual([75, 50]);
  });
});
