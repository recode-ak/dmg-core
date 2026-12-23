import { describe, expect, test } from 'bun:test';
import { WebGraph } from '../graph/web-graph';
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

  test('с этапа показывается путь, в который он входит', () => {
    expect(tourOf(g, 'path', 'lib/way/read').title).toBe('Путь: Путь читателя');
  });

  test('взгляд без своего рассказа ведёт обзор; граф из одного узла его не роняет', () => {
    expect(tourOf(g, 'gaps', '').title).toBe('Обзор');
    expect(tourOf(bare, 'map', '').steps).toHaveLength(1);
  });
});
