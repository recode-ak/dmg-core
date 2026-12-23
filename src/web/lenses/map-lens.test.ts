import { describe, expect, test } from 'bun:test';
import { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import type { Point, Scene } from '../scene/scene.types';
import { mapLens } from './map-lens';

const measure = (text: string, px: number): number => text.length * px * 0.45;
const node = (
  id: string,
  kind: string,
  label: string,
  parent?: string,
): WebNode => ({
  id,
  kind,
  label,
  description: '',
  ...(parent ? { parent } : {}),
  props: kind === 'useCase' ? { type: 'command', callers: ['user'] } : {},
});

/** Модули без интерфейса: `ops` операций в каждом, операция меняет данные всех модулей по кругу. */
function plain(modules: number, ops: number, label = 'Имя'): WebGraph {
  const ids = Array.from({ length: modules }, (_, m) => `m${m}`);
  const data = ids.flatMap((m) => [`${m}/a`, `${m}/b`, `${m}/c`]);
  const acts = ids.flatMap((m) =>
    Array.from({ length: ops }, (_, i) => `${m}/op${i}`),
  );
  const own = (id: string): string => id.split('/')[0] ?? '';
  return new WebGraph({
    app: { name: 'a', version: '1' },
    providers: [],
    nodes: [
      ...ids.map((id) => node(id, 'module', label)),
      ...data.map((id) => node(id, 'aggregate', label, own(id))),
      ...acts.map((id) => node(id, 'useCase', label, own(id))),
    ],
    edges: acts.map((from, i) => ({
      from,
      kind: 'touches',
      to: data[i % data.length] ?? '',
    })),
  });
}
const sceneOf = (g: WebGraph, expanded: readonly string[] = []): Scene =>
  mapLens.build({ g, measure, dev: false, expanded: new Set(expanded) }, '')
    .scene;

describe('карта', () => {
  test('без интерфейса: у рамки действий и рамки данных одного модуля ключи разные', () => {
    const { bands = [] } = sceneOf(plain(3, 2));
    const keys = bands.map((b) => b.key);
    expect(keys).toHaveLength(6);
    expect(new Set(keys).size).toBe(6);
  });

  test('130 действий в модуле: на виду часть, остальные раскрываются', () => {
    const g = plain(1, 130);
    const { nodes, edges } = sceneOf(g);
    const more = nodes.find((n) => n.key === 'more:m0');
    expect(more?.title).toBe('Показать ещё 106');
    expect(edges.filter((e) => e.from === 'more:m0')).toHaveLength(3);
    const planets = nodes.filter((n) => n.shape === 'planet');
    expect(Math.max(...planets.map((n) => n.y))).toBeLessThan(700);
    const all = sceneOf(g, ['m0']).nodes;
    expect(all.filter((n) => n.shape === 'card')).toHaveLength(130);
  });

  test('длинные названия не расширяют середину: рамки не заходят друг на друга', () => {
    const { bands = [] } = sceneOf(
      plain(4, 5, 'Очень длинное имя '.repeat(12)),
    );
    for (const [i, a] of bands.entries())
      for (const b of bands.slice(i + 1)) {
        const apart =
          a.x + a.w <= b.x ||
          b.x + b.w <= a.x ||
          a.y + a.h <= b.y ||
          b.y + b.h <= a.y;
        expect([a.key, b.key, apart]).toEqual([a.key, b.key, true]);
      }
  });

  test('линия не проходит ни через чужой круг, ни через заголовок рамки', () => {
    const { nodes, edges, bands = [] } = sceneOf(plain(5, 9));
    const at = new Map(nodes.map((n) => [n.key, n]));
    const planets = nodes.filter((n) => n.shape === 'planet');
    const heads = bands.filter((b) => b.key.startsWith('data:'));
    for (const edge of edges) {
      const to = at.get(edge.to);
      const via = edge.points ?? [];
      expect(via.length).toBeGreaterThan(0);
      if (!to) throw new Error('У линии нет конца');
      const line: Point[] = [...via, [to.x, to.y]];
      for (const [x, y] of dots(line)) {
        const hit = planets.find(
          (p) => p !== to && Math.hypot(p.x - x, p.y - y) < p.w / 2 + 4,
        );
        const head = heads.find(
          (b) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + 24,
        );
        expect([edge.key, hit?.key, head?.key]).toEqual([
          edge.key,
          undefined,
          undefined,
        ]);
      }
    }
  });
});

/** Точки ломаной через каждые два пикселя. */
function dots(line: readonly Point[]): Point[] {
  return line.slice(1).flatMap((q, i): Point[] => {
    const p = line[i] ?? q;
    const n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2) + 1;
    return Array.from({ length: n }, (_, k) => [
      p[0] + ((q[0] - p[0]) * k) / n,
      p[1] + ((q[1] - p[1]) * k) / n,
    ]);
  });
}
