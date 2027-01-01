import { EDGE, NODE } from '../graph/kinds';
import { type ModuleLink, moduleLinks } from '../graph/module-links';
import type { WebGraph } from '../graph/web-graph';
import type { Brief, SceneNode } from '../scene/scene.types';
import type { Lens } from './lens.types';
import { card, label, section } from './lens-kit';
import { rankedScene } from './ranked-scene';
import { count, edgeWords } from './words';

const LINK_WORDS: Record<string, [string, string, string]> = {
  [EDGE.calls]: ['вызов', 'вызова', 'вызовов'],
  [EDGE.subscribes]: ['подписка', 'подписки', 'подписок'],
  [EDGE.failsWith]: ['отказ', 'отказа', 'отказов'],
  [EDGE.touches]: ['обращение', 'обращения', 'обращений'],
  [EDGE.emits]: ['событие', 'события', 'событий'],
  [EDGE.checks]: ['правило', 'правила', 'правил'],
};

const linkKey = (l: ModuleLink): string => `mod:${l.from}>${l.to}`;

/** Сколько связей; разработчику — каких: «8 вызовов, 2 подписки». */
function how(g: WebGraph, l: ModuleLink, dev: boolean): string {
  if (!dev && l.via.length > 0)
    return count(l.via.length, 'связь', 'связи', 'связей');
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
}

/** Чем модуль занимается: данные, к которым обращаются чаще. */
function contents(g: WebGraph, id: string): string {
  const data = g
    .children(id, NODE.aggregate)
    .map((a) => ({ a, used: g.sources(a.id, EDGE.touches).length }))
    .sort((x, y) => y.used - x.used)
    .map(({ a }) => a.label);
  if (data.length === 0) return 'своих данных нет';
  const rest = data.length - 2;
  return `${data.slice(0, 2).join(', ')}${rest > 0 ? ` и ещё ${rest}` : ''}`;
}

export const modulesLens: Lens = {
  id: 'modules',
  tab: 'Модули',
  question: 'Как связаны API-модули и через что',
  words: 'часть части программы состав устройство зависимости',
  more: true,
  available: (g) => g.ofKind(NODE.module).length > 1,
  detail: linkBrief,
  build(ctx) {
    const { g } = ctx;
    const links = moduleLinks(g);
    const all = g.ofKind(NODE.module);
    const n = all.length;
    const nodes = all.map((node): SceneNode => {
      const alone = !links.some((l) => l.from === node.id || l.to === node.id);
      const base = card(ctx, node, {
        w: 214,
        sub: alone ? 'ни с чем не связан' : contents(g, node.id),
        loose: Boolean(node.props.external),
      });
      return { ...base, h: base.h + 6 };
    });
    const scene = rankedScene(
      ctx.measure,
      nodes,
      links.map((l) => ({
        key: linkKey(l),
        from: l.from,
        to: l.to,
        role: l.via.length > 0 ? 'data' : 'plain',
        width: 1.4 + Math.min(5, Math.sqrt(l.via.length) * 1.1),
        ...(l.via.length === 0
          ? { soft: true }
          : { label: how(g, l, ctx.dev) }),
      })),
      { flow: 'down', gap: 44, rankGap: 92 },
    );
    return {
      scene: { ...scene, trace: 'near' },
      legend: { data: 'API-модуль' },
      lines: {
        solid: { data: 'опирается на; толще — больше связей' },
        soft: { plain: 'объявлено, но чем связаны, не видно' },
      },
      brief: {
        lead: `${count(n, 'API-модуль', 'API-модуля', 'API-модулей')}, ${count(links.length, 'связь', 'связи', 'связей')}. Стрелка — «опирается на»; чем толще, тем больше связей. Нажми на подпись, чтобы увидеть, через что.`,
        sections: g.ofKind(NODE.module).flatMap((m) =>
          section(
            m.label,
            links
              .filter((l) => l.from === m.id)
              .map((l) => ({
                key: linkKey(l),
                text: `→ ${label(g, l.to)}`,
                note: how(g, l, ctx.dev),
              })),
            'data',
          ),
        ),
        caveats: [
          ...(links.some((l) => l.via.length === 0)
            ? [
                'Пунктир: зависимость объявлена, но чем модули связаны, не видно. Причина может быть в коде: например, права.',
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
  const link = moduleLinks(g).find((l) => linkKey(l) === key);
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
        ? ['Зависимость объявлена, но чем модули связаны, не видно.']
        : [],
  };
}
