import { moduleLinks } from '../graph/module-links';
import type { WebGraph } from '../graph/web-graph';
import { ringOrder } from '../scene/layout';
import type { Brief, SceneEdge, SceneNode } from '../scene/scene.types';
import type { Lens } from './lens.types';
import { card, label, section } from './lens-kit';
import { count, edgeWords } from './words';

const LINK_WORDS: Record<string, [string, string, string]> = {
  calls: ['вызов', 'вызова', 'вызовов'],
  subscribes: ['подписка', 'подписки', 'подписок'],
  failsWith: ['отказ', 'отказа', 'отказов'],
  touches: ['обращение', 'обращения', 'обращений'],
  emits: ['событие', 'события', 'событий'],
  checks: ['правило', 'правила', 'правил'],
};

export const modulesLens: Lens = {
  id: 'modules',
  tab: 'Модули',
  question: 'Как связаны части программы и через что',
  more: true,
  available: (g) => g.ofKind('module').length > 1,
  detail: linkBrief,
  build(ctx) {
    const { g } = ctx;
    const links = moduleLinks(g);
    const order = ringOrder(
      g.ofKind('module').map((m) => m.id),
      links,
    );
    const n = order.length;
    const rx = n < 4 ? 260 : 480;
    const ry = n < 4 ? 150 : 330;
    const nodes = order.flatMap((id, i): SceneNode[] => {
      const node = g.node(id);
      if (!node) return [];
      const a = (i / n) * 2 * Math.PI - Math.PI / 2;
      const data = g.children(id, 'aggregate').length;
      const ops = g
        .children(id)
        .filter((c) =>
          ['useCase', 'eventReaction', 'job'].includes(c.kind),
        ).length;
      const base = card(ctx, node, {
        w: 230,
        sub:
          ops + data === 0
            ? 'пока пусто'
            : `${count(data, 'вид данных', 'вида данных', 'видов данных')}, ${count(ops, 'операция', 'операции', 'операций')}`,
        loose: Boolean(node.props.external),
      });
      return [
        { ...base, h: base.h + 8, x: Math.cos(a) * rx, y: Math.sin(a) * ry },
      ];
    });
    const how = (l: (typeof links)[number]): string => {
      const kinds = [...new Set(l.via.map((v) => v.kind))];
      return (
        kinds
          .map((k) => {
            const c = l.via.filter((v) => v.kind === k).length;
            const w = LINK_WORDS[k];
            return w ? count(c, ...w) : `${g.edgeKind(k).label}: ${c}`;
          })
          .join(', ') || 'только объявлена'
      );
    };
    const edges = links.map(
      (l): SceneEdge => ({
        key: `mod:${l.from}>${l.to}`,
        from: l.from,
        to: l.to,
        role: l.via.length > 0 ? 'data' : 'plain',
        style: 'bend',
        bend: 0.16,
        arrow: true,
        width: 1.4 + Math.min(5, Math.sqrt(l.via.length) * 1.1),
        ...(l.via.length === 0 ? { soft: true } : { label: how(l) }),
      }),
    );
    return {
      scene: { nodes, edges, bands: [], trace: 'near' },
      brief: {
        lead: `${count(n, 'часть', 'части', 'частей')}, ${count(links.length, 'связь', 'связи', 'связей')}. Стрелка — «опирается на»; чем толще, тем больше связей. Нажми на линию, чтобы увидеть, через что.`,
        sections: g.ofKind('module').flatMap((m) =>
          section(
            m.label,
            links
              .filter((l) => l.from === m.id)
              .map((l) => ({
                key: `mod:${l.from}>${l.to}`,
                text: `→ ${label(g, l.to)}`,
                note: how(l),
              })),
            'data',
          ),
        ),
        caveats: [
          ...(links.some((l) => l.via.length === 0)
            ? [
                'Пунктир: зависимость объявлена, но ни вызова, ни подписки в графе нет. Причина может быть в коде: например, права.',
              ]
            : []),
          ...links
            .filter((l) => !l.declared)
            .map(
              (l) =>
                `Связь «${label(g, l.from)}» → «${label(g, l.to)}» есть, а зависимость не объявлена.`,
            ),
        ],
      },
    };
  },
};

/** Через что связаны два модуля — для боковой панели. */
function linkBrief(g: WebGraph, key: string): Brief | undefined {
  const link = moduleLinks(g).find((l) => `mod:${l.from}>${l.to}` === key);
  if (!link) return undefined;
  const kinds = [...new Set(link.via.map((v) => v.kind))];
  return {
    lead: `«${label(g, link.from)}» опирается на «${label(g, link.to)}»${link.declared ? '' : ', хотя зависимость не объявлена'}.`,
    sections: kinds.flatMap((kind) =>
      section(
        edgeWords(g, kind, 'out'),
        link.via
          .filter((v) => v.kind === kind)
          .map((v) => ({
            key: v.from.id,
            text: v.from.label,
            note: `→ ${v.to.label}`,
          })),
      ),
    ),
    caveats:
      link.via.length === 0
        ? ['Зависимость объявлена, но ни вызова, ни подписки в графе нет.']
        : [],
  };
}
