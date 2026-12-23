import { gaps } from '../graph/gaps';
import { uniqueBy } from '../graph/unique-by';
import { hubScene } from './hub-scene';
import type { Lens } from './lens.types';
import { item, section } from './lens-kit';

export const gapsLens: Lens = {
  id: 'gaps',
  tab: 'Обрывы',
  question: 'Где связи обрываются',
  more: true,
  available: (g) => gaps(g).length > 0,
  build(ctx) {
    const { g } = ctx;
    const all = gaps(g);
    const items = uniqueBy(
      all.flatMap((x) => x.nodes),
      (n) => n.id,
    ).map((node) => ({
      node,
      sub: g.node(node.parent ?? '')?.label ?? '',
      hubs: all
        .filter((x) => x.nodes.includes(node))
        .map((x) => `gap:${x.key}`),
    }));
    const scene = hubScene(
      ctx,
      all.map((x) => ({ key: `gap:${x.key}`, title: x.title, role: 'plain' })),
      items,
      250,
    );
    return {
      scene: {
        ...scene,
        nodes: scene.nodes.map((n) =>
          n.shape === 'hub' ? { ...n, w: 128, h: 128 } : n,
        ),
      },
      brief: {
        lead:
          all.length === 0
            ? 'Обрывов нет: у каждого узла есть с кем связаться.'
            : 'Не ошибки, а места, куда стоит посмотреть: здесь граф не видит продолжения.',
        sections: all.flatMap((x) =>
          section(
            x.title,
            x.nodes.map((n) => item(n, g.node(n.parent ?? '')?.label)),
            undefined,
            x.note,
          ).map((s) => ({ ...s, key: `gap:${x.key}` })),
        ),
        caveats: [],
      },
    };
  },
};
