import { describe, expect, test } from 'bun:test';
import { WebGraph } from '../graph/web-graph';
import type { NodeProps } from '../graph/web-graph.types';
import { LENSES } from '../lenses/lenses';
import { library } from '../library.test-kit';
import type { Scene } from '../scene/scene.types';
import type { Tour, TourStep } from './tour.types';
import { tourOf } from './tours';

const measure = (text: string, px: number): number => text.length * px * 0.45;
const bare = new WebGraph({
  app: { name: 'a', version: '1' },
  providers: [],
  nodes: [{ id: 'a', kind: 'app', label: 'А', description: '', props: {} }],
  edges: [],
});

function sceneOf(g: WebGraph, step: TourStep): Scene {
  const lens = LENSES.find((l) => l.id === step.lens);
  if (!lens) throw new Error(`Нет взгляда ${step.lens}`);
  const ctx = { g, measure, dev: false, expanded: new Set<string>() };
  return lens.build(ctx, step.subject).scene;
}
const named = (name: string) => ({ name, label: name });
const stage = (id: string, props: NodeProps) => ({
  id,
  kind: 'processStage',
  label: id,
  description: '',
  props,
  parent: 'p',
});
/** Путь, где свернуть можно по-всякому: вперёд, назад, на месте, в конец и по итогам вложенного пути. */
const winding = new WebGraph({
  app: { name: 'a', version: '1' },
  providers: [],
  nodes: [
    {
      id: 'p',
      kind: 'process',
      label: 'Извилистый',
      description: '',
      props: {
        stages: ['a', 'b', 'c', 'd'],
        outcomes: [named('end'), named('gone')],
      },
    },
    stage('p/a', { next: [{ when: 'дальше', to: 'b' }] }),
    stage('p/b', {
      next: [
        { when: 'дальше', to: 'c' },
        { when: 'сначала', to: 'a' },
        { when: 'ещё раз', to: 'b' },
        { when: 'ушёл', outcome: 'gone' },
      ],
      nested: [
        {
          process: 'q',
          outcomes: [
            { name: 'дальше', to: 'c' },
            { name: 'тут же', to: 'b' },
            { name: 'через этап', to: 'd' },
            { name: 'бросил', outcome: 'gone' },
          ],
        },
      ],
    }),
    stage('p/c', { next: [{ when: 'дальше', to: 'd' }] }),
    stage('p/d', {
      next: [
        { when: 'всё', outcome: 'end' },
        { when: 'ушёл', outcome: 'gone' },
      ],
    }),
    {
      id: 'q',
      kind: 'process',
      label: 'Внутренний',
      description: '',
      props: { stages: [], outcomes: [] },
    },
  ],
  edges: [{ from: 'p/b', kind: 'nests', to: 'q' }],
});
const titles = (tour: Tour): string[] => tour.steps.map((s) => s.title);

describe('показ', () => {
  const g = library();
  const tours = [
    tourOf(g, 'map', ''),
    tourOf(g, 'path', 'lib/way'),
    tourOf(g, 'cascade', 'lib/loan/giveBack'),
    tourOf(g, 'cascade', 'ui/first'),
    tourOf(g, 'cascade', 'lib/loan/watch'),
    tourOf(g, 'cascade', 'lib/loan/loan/returned'),
  ];

  for (const tour of tours) {
    test(`${tour.title}: у каждого шага есть слова, а свет и камера — на том, что есть в сцене`, () => {
      expect(tour.steps.length).toBeGreaterThan(0);
      for (const step of tour.steps) {
        expect(step.title).not.toBe('');
        expect(step.text).not.toMatch(/undefined|«»|^$/);
        const scene = sceneOf(g, step);
        expect(scene.nodes.length).toBeGreaterThan(0);
        const { lit, frame, fresh } = step.shoot?.(scene) ?? {};
        const keys = [...scene.nodes, ...scene.bands].map((x) => x.key);
        const lines = scene.edges.map((e) => e.key);
        if (lit) expect(lit.nodes.size).toBeGreaterThan(0);
        for (const key of lit?.nodes ?? []) expect(keys).toContain(key);
        for (const key of frame ?? []) expect(keys).toContain(key);
        for (const key of fresh ?? []) expect(lines).toContain(key);
      }
    });
  }

  test('одно действие — волнами: нажали, изменилось, случилось, откликнулась, пришло', () => {
    expect(titles(tourOf(g, 'cascade', 'lib/loan/giveBack'))).toEqual([
      'Нажали',
      'Изменилось',
      'Случилось',
      'Программа откликнулась',
      'Людям пришло',
      'Всё вместе',
    ]);
  });

  test('свет нарастает: уже рассказанное не гаснет', () => {
    const { steps } = tourOf(g, 'cascade', 'lib/loan/giveBack');
    let before = new Set<string>();
    for (const step of steps) {
      const lit = step.shoot?.(sceneOf(g, step)).lit;
      if (!lit) continue;
      expect([...before].every((key) => lit.nodes.has(key))).toBe(true);
      before = new Set(lit.nodes);
    }
    expect(before.size).toBeGreaterThan(3);
  });

  test('путь идёт по этапам в порядке автора; где есть операции — крупный план', () => {
    const tour = tourOf(g, 'path', 'lib/way');
    expect(titles(tour)).toEqual([
      'Путь читателя',
      '1. Берёт книгу',
      '2. Читает',
      '3. Возвращает',
      '3. Возвращает: что здесь делают',
      'Чем кончается',
    ]);
    expect(tour.steps[2]?.text).toContain(
      'Внутри этапа идёт ещё путь: «Отзыв»',
    );
    expect(tour.next).toMatchObject({
      lens: 'cascade',
      subject: 'lib/loan/giveBack',
    });
  });

  test('число поворотов в словах этапа — число фишек у него на рисунке', () => {
    const counts = (graph: WebGraph, id: string): number[] =>
      tourOf(graph, 'path', id).steps.flatMap((step) => {
        const at = step.subject === id && /^\d+\. /.test(step.title);
        if (!at) return [];
        const scene = sceneOf(graph, step);
        const from = scene.nodes.filter((n) => n.mark)[
          Number.parseInt(step.title, 10) - 1
        ]?.key;
        const drawn = scene.edges.filter(
          (e) => e.from === from && e.to.startsWith('exit:'),
        ).length;
        const said = /Отсюда (\d+)/.exec(step.text)?.[1] ?? '0';
        expect(`${step.title}: ${said}`).toBe(`${step.title}: ${drawn}`);
        return [drawn];
      });
    expect(counts(winding, 'p')).toEqual([0, 5, 0, 2]);
    expect(counts(g, 'lib/way')).toEqual([0, 0, 2]);
  });

  test('с этапа показывается путь, в который он входит', () => {
    expect(tourOf(g, 'path', 'lib/way/read').title).toBe('Путь: Путь читателя');
  });

  test('взгляд без своего рассказа ведёт обзор; граф из одного узла его не роняет', () => {
    expect(tourOf(g, 'gaps', '').title).toBe('Обзор');
    expect(tourOf(bare, 'map', '').steps).toHaveLength(1);
  });
});
