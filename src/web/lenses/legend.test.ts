import { expect, test } from 'bun:test';
import { WebGraph } from '../graph/web-graph';
import { library } from '../library.test-kit';
import type { Scene, SceneEdge, SceneNode } from '../scene/scene.types';
import { legendOf, linesOf } from './legend';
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
    // Линии: каждый вид, что есть на рисунке, и ни одного лишнего.
    const lines = linesOf(view);
    const has = (kind: string) => lines.some(({ line }) => line === kind);
    expect(has('dashed')).toBe(edges.some((e) => e.soft));
    expect(lines.length > 0).toBe(edges.length > 0);
    const texts = lines.map(({ line, text }) => `${line} ${text}`);
    expect(texts).toHaveLength(new Set(texts).size);
  });
}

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

/** Рисунок из одних связей. */
const drawn = (...edges: Partial<SceneEdge>[]) => ({
  brief,
  scene: {
    ...sceneOf(),
    edges: edges.map((edge, i) => ({
      ...{ key: `${i}`, from: 'a', to: 'b', role: 'plain', style: 'side' },
      ...edge,
    })) as SceneEdge[],
  },
});

test('у взгляда свой смысл цвета — в легенде он, а не общий', () => {
  const scene = sceneOf({ role: 'person' });
  expect(legendOf({ scene, brief, legend: { person: 'роль' } })).toEqual([
    { role: 'person', text: 'роль' },
  ]);
});

test('линии: цвет и пунктир — отдельными строками', () => {
  const view = drawn(
    { role: 'event', soft: true, arrow: true },
    { role: 'person' },
    { role: 'person', soft: true },
  );
  expect(linesOf(view)).toEqual([
    { line: 'solid', role: 'person', text: 'от действия человека' },
    { line: 'solid', role: 'event', tip: true, text: 'от события' },
    { line: 'dashed', tip: true, text: 'бывает не всегда' },
  ]);
});

test('линии: свои слова взгляда; у цвета, что бывает только пунктиром, сплошной нет', () => {
  const view = drawn({ role: 'data' }, { role: 'plain', soft: true });
  const lines = {
    solid: { data: 'опирается' },
    soft: { plain: 'только объявлена' },
  };
  expect(linesOf({ ...view, lines })).toEqual([
    { line: 'solid', role: 'data', text: 'опирается' },
    { line: 'dashed', role: 'plain', text: 'только объявлена' },
  ]);
});

test('линии: одно слово на все цвета — одна строка без цвета', () => {
  const view = drawn({ role: 'data' }, { role: 'plain' });
  expect(linesOf({ ...view, lines: { solid: 'связь' } })).toEqual([
    { line: 'solid', text: 'связь' },
  ]);
});

test('линии: слово есть у каждого цвета', () => {
  const roles = ['person', 'program', 'event', 'message', 'data', 'fault'];
  const view = drawn(...[...roles, 'plain'].map((role) => ({ role }) as never));
  expect(linesOf(view).map(({ role, text }) => `${role}: ${text}`)).toEqual([
    'person: от действия человека',
    'program: от действия программы',
    'event: от события',
    'message: приходит сообщение',
    'data: меняет данные',
    'fault: отказ',
    'plain: связь',
  ]);
});

test('линии: пунктир со своим словом не отнимает строку у сплошной того же цвета', () => {
  const view = drawn({ role: 'plain' }, { role: 'plain', soft: true });
  const lines = { soft: { plain: 'только объявлена' } };
  expect(linesOf({ ...view, lines })).toEqual([
    { line: 'solid', role: 'plain', text: 'связь' },
    { line: 'dashed', role: 'plain', text: 'только объявлена' },
  ]);
});

test('линии: у двух цветов одно слово — строка одна, без цвета, стрелка не теряется', () => {
  const view = drawn({ role: 'data', arrow: true }, { role: 'plain' });
  const lines = { solid: { data: 'опирается', plain: 'опирается' } };
  expect(linesOf({ ...view, lines })).toEqual([
    { line: 'solid', tip: true, text: 'опирается' },
  ]);
});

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

/** Строки о линиях у всех предметов взгляда. */
function lineWords(of: WebGraph, id: string): string[] {
  const lens = LENSES.find((one) => one.id === id);
  if (!lens) return [];
  const subjects = lens.subjects?.(of).flatMap(({ nodes }) => nodes) ?? [];
  const texts = (lens.subjects ? subjects.map((n) => n.id) : ['']).flatMap(
    (subject) =>
      linesOf(
        lens.build(
          { g: of, measure, dev: false, expanded: new Set() },
          subject,
        ),
      ),
  );
  const said = texts.map(({ line, role = 'любой', text }) =>
    [line, role, text].join(' · '),
  );
  return [...new Set(said)].sort();
}

/** Та же библиотека без экранов, а проверка сроков ещё и переставляет книги. */
function backend(): WebGraph {
  const { nodes, edges, ...rest } = library().doc;
  const own = nodes.filter(({ id }) => id.startsWith('lib'));
  const ids = new Set(own.map(({ id }) => id));
  const kept = edges.filter(({ from, to }) => ids.has(from) && ids.has(to));
  const calls = { from: 'lib/loan/watch', kind: 'calls', to: 'lib/stock/move' };
  return new WebGraph({ ...rest, nodes: own, edges: [...kept, calls] });
}

test.each([
  [
    'cascade',
    [
      'dashed · data · может и не измениться',
      'dashed · любой · бывает не всегда',
      'solid · data · меняет данные',
      'solid · event · от события',
      'solid · message · приходит сообщение',
      'solid · person · от действия человека',
      'solid · program · от действия программы',
    ],
  ],
  [
    'changes',
    [
      'dashed · person · экран общий: сценарий может быть и другой',
      'dashed · program · просматривает, может и изменить',
      'solid · event · от события',
      'solid · person · от действия человека',
      'solid · program · от действия программы',
    ],
  ],
  [
    'path',
    [
      'dashed · plain · свой путь внутри этапа',
      'solid · data · меняет данные',
      'solid · data · поворот',
      'solid · message · приходит сообщение',
      'solid · person · делает человек',
      'solid · person · основной ход',
      'solid · plain · условие поворота',
    ],
  ],
  ['messages', ['solid · message · кому придёт']],
  [
    'rights',
    ['solid · person · разрешено', 'solid · plain · правило не названо'],
  ],
  ['states', ['solid · data · переход']],
  [
    'modules',
    [
      'dashed · plain · объявлено, но чем связаны, не видно',
      'solid · data · опирается на; толще — больше связей',
    ],
  ],
  ['gaps', ['solid · любой · чего у узла не видно']],
  ['node', ['solid · любой · связь; цвет — как у соседа']],
])('линии: слова взгляда %s', (id, words) => {
  expect(lineWords(g, id)).toEqual(words);
});

test('линии: проверка по расписанию — на карте и в расписании', () => {
  expect([
    lineWords(backend(), 'map'),
    lineWords(backend(), 'schedule'),
  ]).toEqual([
    [
      'dashed · любой · просматривает, может и изменить',
      'solid · person · меняет человек',
      'solid · program · меняет программа',
    ],
    [
      'dashed · любой · может случиться',
      'solid · program · действие программы',
    ],
  ]);
});
