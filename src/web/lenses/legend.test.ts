import { expect, test } from 'bun:test';
import { library } from '../library.test-kit';
import type { Scene } from '../scene/scene.types';
import { legendOf } from './legend';
import { LENSES } from './lenses';

const g = library();
const measure = (text: string, px: number): number => text.length * px * 0.45;

for (const lens of LENSES.filter((l) => l.available?.(g) ?? true)) {
  test(`легенда «${lens.tab}» — только цвета рисунка`, () => {
    const id = lens.subjects?.(g)[0]?.nodes[0]?.id ?? '';
    const view = lens.build(
      { g, measure, dev: false, expanded: new Set() },
      id,
    );
    const { nodes, edges } = view.scene;
    const drawn = new Set<string>([
      ...nodes.flatMap((n) => [n.role, ...(n.ring ?? []).map((r) => r.role)]),
      ...edges.map((e) => e.role),
    ]);
    const roles = legendOf(view).map(([role]) => role);
    expect(roles).not.toContain('plain');
    expect(new Set(roles)).toEqual(
      new Set([...drawn].filter((r) => r !== 'plain')) as Set<never>,
    );
  });
}

test('у взгляда свой смысл цвета — в легенде он, а не общий', () => {
  const scene: Scene = {
    nodes: [],
    bands: [],
    trace: 'near',
    edges: [{ key: 'e', from: 'a', to: 'b', role: 'person', style: 'side' }],
  };
  const brief = { lead: '', sections: [], caveats: [] };
  expect(legendOf({ scene, brief, legend: { person: 'ход' } })).toEqual([
    ['person', 'ход'],
  ]);
});
