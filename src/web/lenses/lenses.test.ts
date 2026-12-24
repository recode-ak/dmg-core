import { describe, expect, test } from 'bun:test';
import { WebGraph } from '../graph/web-graph';
import { library } from '../library.test-kit';
import { defaultSubject, lensesFor } from './lenses';

const measure = (text: string, px: number): number => text.length * px * 0.45;
const bare = new WebGraph({
  app: { name: 'a', version: '1' },
  providers: [],
  nodes: [{ id: 'a', kind: 'app', label: 'А', description: '', props: {} }],
  edges: [],
});

describe('взгляды', () => {
  for (const dev of [false, true]) {
    for (const [name, g] of [
      ['библиотека', library()],
      ['граф из одного узла', bare],
    ] as const) {
      test(`${name}, для разработчика — ${dev}: у связей есть концы, ключи не повторяются, координаты — числа`, () => {
        for (const lens of lensesFor(g)) {
          const { scene } = lens.build(
            { g, measure, dev, expanded: new Set() },
            defaultSubject(g, lens),
          );
          const keys = scene.nodes.map((n) => n.key);
          expect(new Set(keys).size).toBe(keys.length);
          expect(new Set(scene.edges.map((e) => e.key)).size).toBe(
            scene.edges.length,
          );
          for (const e of scene.edges)
            expect([
              lens.id,
              keys.includes(e.from),
              keys.includes(e.to),
            ]).toEqual([lens.id, true, true]);
          for (const n of scene.nodes)
            expect(Number.isFinite(n.x + n.y + n.w + n.h)).toBe(true);
        }
      });
    }
  }

  test('обрывы: круги не налезают друг на друга', () => {
    const g = library();
    const lens = lensesFor(g).find((l) => l.id === 'gaps');
    const ctx = { g, measure, dev: false, expanded: new Set<string>() };
    const { nodes = [] } = lens?.build(ctx, '').scene ?? {};
    const hubs = nodes.filter((n) => n.shape === 'hub');
    expect(hubs.length).toBeGreaterThan(1);
    for (const [i, a] of hubs.entries())
      for (const b of hubs.slice(i + 1))
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.w);
  });

  test('взгляд, которому нечего показать, не предлагается', () => {
    expect(lensesFor(bare).map((l) => l.id)).toEqual(['map', 'node']);
    expect(lensesFor(library()).map((l) => l.id)).toEqual([
      'map',
      'cascade',
      'changes',
      'path',
      'messages',
      'rights',
      'schedule',
      'states',
      'modules',
      'gaps',
      'node',
    ]);
  });
});
