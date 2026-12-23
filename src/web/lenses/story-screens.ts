import { EDGE, NODE } from '../graph/kinds';
import { uniqueBy } from '../graph/unique-by';
import type { WebNode } from '../graph/web-graph.types';
import { layered, longestRanks } from '../scene/layout';
import type { LensContext, View } from './lens.types';
import { card, item, put, section } from './lens-kit';

/** Сторис, которая ничего не меняет: её экраны и переходы между ними. */
export function storyScreens(ctx: LensContext, story: WebNode): View {
  const { g } = ctx;
  const screens = g
    .targets(story.id, EDGE.includes)
    .filter((n) => n.kind === NODE.screen);
  const known = new Set(screens.map((s) => s.id));
  const pairs = uniqueBy(
    screens.flatMap((s) =>
      g.children(s.id).flatMap((a) =>
        g
          .targets(a.id, EDGE.leadsTo)
          .filter((t) => known.has(t.id) && t.id !== s.id)
          .map((t) => ({ from: s.id, to: t.id, label: a.label })),
      ),
    ),
    (p) => `${p.from}>${p.to}`,
  );
  const next = g.targets(story.id, EDGE.leads);
  const start =
    story.props.start && known.has(story.props.start)
      ? [story.props.start]
      : screens.slice(0, 1).map((s) => s.id);
  const rank = longestRanks(
    [...start, ...screens.map((s) => s.id).filter((s) => !start.includes(s))],
    pairs,
  );
  const nodes = [
    card(ctx, story, { main: true, wave: 0 }),
    ...screens.map((s) => card(ctx, s, { wave: 1 + (rank.get(s.id) ?? 0) })),
    ...next.map((s) =>
      card(ctx, s, { wave: 3 + Math.max(0, ...rank.values()), pale: true }),
    ),
  ];
  const lead = [
    ...start.map((to) => ({ from: story.id, to })),
    ...pairs.filter((p) => (rank.get(p.to) ?? 0) > (rank.get(p.from) ?? 0)),
  ];
  const { at, columns } = layered(
    nodes.map((n) => ({ ...n, rank: n.wave ?? 0 })),
    lead,
    { gapX: 90, gapY: 14 },
  );
  put(nodes, at);
  const last = [...columns.values()].at(-1);
  const top = Math.min(...nodes.map((n) => n.y - n.h / 2)) - 40;
  return {
    scene: {
      nodes,
      trace: 'near',
      waves: true,
      bands:
        next.length > 0 && last
          ? [
              {
                key: 'head:next',
                kind: 'head',
                x: last.x - last.w / 2,
                y: top,
                w: last.w,
                h: 24,
                title: 'Отсюда можно перейти',
              },
            ]
          : [],
      edges: lead.map((p) => ({
        key: `${p.from}>${p.to}`,
        from: p.from,
        to: p.to,
        role: 'person',
        style: 'side',
        arrow: true,
        wave: nodes.find((n) => n.key === p.to)?.wave ?? 0,
      })),
    },
    brief: {
      lead: 'Этот сценарий ничего не меняет: человек только смотрит и переходит дальше.',
      sections: [
        ...section(
          'Экраны',
          screens.map((s) => item(s)),
          'person',
        ),
        ...section(
          'Куда ведёт',
          next.map((s) => item(s)),
          'person',
        ),
      ],
      caveats: ['Показаны переходы вперёд; кнопки «назад» опущены.'],
    },
  };
}
