import { expect, test } from 'bun:test';
import { library } from '../library.test-kit';
import type { Scene, SceneNode } from '../scene/scene.types';
import { legendOf } from './legend';
import { LENSES } from './lenses';

const g = library();
const measure = (text: string, px: number): number => text.length * px * 0.45;

for (const lens of LENSES.filter((l) => l.available?.(g) ?? true)) {
  test(`легенда «${lens.tab}» — цвета и значки рисунка, и только они`, () => {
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
    const signs = legendOf(view);
    const roles = signs.flatMap(({ role }) => role ?? []);
    expect(roles).not.toContain('plain');
    expect(new Set(roles)).toEqual(
      new Set([...drawn].filter((r) => r !== 'plain')) as Set<never>,
    );
    const badges = nodes.filter((n) => n.shape === 'card' && n.glyph);
    const glyphs = signs.flatMap(({ glyph }) => glyph ?? []);
    expect(glyphs).toHaveLength(new Set(glyphs).size);
    expect(new Set(glyphs)).toEqual(
      new Set(badges.map((n) => n.glyph)) as Set<never>,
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
    { role: 'person', text: 'ход' },
  ]);
});

/** Сцена из узлов без связей. */
const sceneOf = (...nodes: Partial<SceneNode>[]): Scene => ({
  nodes: nodes.map((node, i) => ({
    ...{ key: `${i}`, x: 0, y: 0, w: 1, h: 1, title: '', shape: 'card' },
    ...{ role: 'plain', ...node },
  })) as SceneNode[],
  bands: [],
  edges: [],
  trace: 'near',
});
const brief = { lead: '', sections: [], caveats: [] };

test('цвет и значок говорят одно — одной строкой, разное — двумя', () => {
  const scene = sceneOf(
    { role: 'event', glyph: 'spark' },
    { role: 'program', glyph: 'clock' },
    { role: 'person', glyph: 'operation' },
    { role: 'program', glyph: 'operation' },
  );
  expect(legendOf({ scene, brief })).toEqual([
    { role: 'person', text: 'делает человек' },
    { role: 'program', text: 'программа сама' },
    { role: 'event', glyph: 'spark', text: 'событие' },
    { glyph: 'operation', text: 'действие' },
    { glyph: 'clock', text: 'по расписанию' },
  ]);
});

test('у цвета свой смысл — значок того же цвета стоит отдельно', () => {
  const scene = sceneOf({ role: 'data', glyph: 'data' });
  expect(legendOf({ scene, brief, legend: { data: 'поворот' } })).toEqual([
    { role: 'data', text: 'поворот' },
    { glyph: 'data', text: 'данные' },
  ]);
});

test('значок не на карточке не рисуется — и в легенде его нет', () => {
  const scene = sceneOf({ shape: 'chip', glyph: 'rule' });
  expect(legendOf({ scene, brief })).toEqual([]);
});

test('значок другого цвета слов цвета не забирает', () => {
  const scene = sceneOf(
    { role: 'fault', shape: 'chip' },
    { role: 'plain', glyph: 'fault' },
  );
  expect(legendOf({ scene, brief })).toEqual([
    { role: 'fault', text: 'отказ' },
    { glyph: 'fault', text: 'отказ' },
  ]);
});

test('модуль называется по тому, какие модули на рисунке', () => {
  const api = { role: 'data', glyph: 'module' } as const;
  const ui = { role: 'person', glyph: 'module' } as const;
  const words = (...nodes: Partial<SceneNode>[]) =>
    legendOf({ scene: sceneOf(...nodes), brief })
      .filter((sign) => sign.glyph)
      .map((sign) => sign.text);
  expect(words(api)).toEqual(['API-модуль']);
  expect(words(ui)).toEqual(['UI-модуль']);
  expect(words(api, ui)).toEqual(['API-модуль или UI-модуль']);
});

test('взгляд «Модули» называет синий цвет модулем, а не данными', () => {
  const lens = LENSES.find((one) => one.id === 'modules');
  const ctx = { g, measure, dev: false, expanded: new Set<string>() };
  const view = lens?.build(ctx, '');
  expect(view && legendOf(view)).toContainEqual({
    ...{ role: 'data', glyph: 'module', text: 'API-модуль' },
  });
});
