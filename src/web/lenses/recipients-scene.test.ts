import { describe, expect, test } from 'bun:test';
import { audiences } from '../graph/audiences';
import { WebGraph } from '../graph/web-graph';
import type { SceneNode } from '../scene/scene.types';
import { messagesLens } from './messages-lens';
import { recipientKey } from './recipients-scene';

const measure = (text: string, px: number): number => text.length * px * 0.45;

/** По `n` сообщений каждому получателю и одно — первым двум сразу. */
function mail(sizes: readonly number[]): WebGraph {
  const who = ['Студенту', 'Ментору', 'Автору', 'Гостю', 'Соседу', 'Другу'];
  const texts = sizes.flatMap((n, i) =>
    Array.from({ length: n }, () => `${who[i]} сообщают новости.`),
  );
  return new WebGraph({
    app: { name: 'a', version: '1' },
    providers: [],
    nodes: [...texts, 'Студенту и ментору сообщают об отмене.'].map(
      (description, i) => ({
        id: `n${i}`,
        kind: 'notification',
        label: `Сообщение ${i}`,
        description,
        props: {},
      }),
    ),
    edges: [],
  });
}
const sceneOf = (g: WebGraph) =>
  messagesLens.build({ g, measure, dev: false, expanded: new Set() }, '').scene;

describe('сообщения по получателям', () => {
  const g = mail([12, 8, 7, 5, 3, 2]);
  const { nodes, edges } = sceneOf(g);

  test('сообщение двоим стоит у каждого, счёт в заголовке — по рисунку', () => {
    const both = nodes.filter((n) => n.id === 'n37');
    expect(both).toHaveLength(2);
    expect(new Set(nodes.map((n) => n.key)).size).toBe(nodes.length);
    for (const who of audiences(g)) {
      const key = recipientKey(who);
      const drawn = edges.filter((e) => e.to === key).length;
      expect(drawn).toBe(who.notifications.length);
      expect(nodes.find((n) => n.key === key)?.title).toContain(` ${drawn} `);
    }
  });

  test('рисунок занимает холст: шире, чем высок, и карточки не налезают', () => {
    const size = (at: (n: SceneNode) => [number, number]): number => {
      const [low, high] = [0, 1].map((i) => nodes.map((n) => at(n)[i] ?? 0));
      return Math.max(...(high ?? [])) - Math.min(...(low ?? []));
    };
    const w = size((n) => [n.x - n.w / 2, n.x + n.w / 2]);
    const h = size((n) => [n.y - n.h / 2, n.y + n.h / 2]);
    expect(w / h).toBeGreaterThan(1.2);
    expect(w / h).toBeLessThan(2.3);
    for (const [i, a] of nodes.entries())
      for (const b of nodes.slice(i + 1)) {
        const apart =
          Math.abs(a.x - b.x) >= (a.w + b.w) / 2 ||
          Math.abs(a.y - b.y) >= (a.h + b.h) / 2;
        expect([a.key, b.key, apart]).toEqual([a.key, b.key, true]);
      }
  });
});
