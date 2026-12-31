import { type Audience, audiences } from '../graph/audiences';
import { type NeighbourGroup, neighbours } from '../graph/neighbours';
import type { Band, Scene, SceneEdge, SceneNode } from '../scene/scene.types';
import { framed } from './framed';
import type { Lens, LensContext } from './lens.types';
import { card, EMPTY, hintOf, item, section, shortId } from './lens-kit';
import { count, edgeWords, lookOf } from './words';

const ROOT_W = 224;
/** Два столбца уже: иначе мелкие подписи на первом кадре не прочесть. */
const CARD_W = { 1: 236, 2: 196 } as const;
/** Просвет между узлом и рамками: в нём расходятся линии. */
const GUTTER = { 1: 84, 2: 64 } as const;
/** Больше видов связи на первом кадре — уже теснота. */
const ROOMY = 7;
const FRAME_GAP = 12;

export const nodeLens: Lens = {
  id: 'node',
  tab: 'Все связи',
  question: 'С чем связано',
  subjects(g) {
    const kinds = [...new Set(g.nodes.map((n) => n.kind))];
    return kinds.map((k) => ({
      title: g.nodeKind(k).label,
      nodes: g.ofKind(k),
    }));
  },
  more: true,
  // Первым — узел с разными связями, но не теснота: у контейнеров связей много, а вид один.
  weight(g, n) {
    const kinds = neighbours(g, n.id).length;
    const links = g.in(n.id).length + g.out(n.id).length;
    return (kinds > ROOMY ? 0 : kinds * 1000) + links;
  },
  jump: (_, node) => ({ id: node.id, text: 'С чем связано' }),
  build(ctx, id) {
    const { g } = ctx;
    const root = g.node(id);
    if (!root) return EMPTY;
    const groups = neighbours(g, id);
    const people = audiences(g);
    const center = card(ctx, root, {
      main: true,
      w: ROOT_W,
      sub: lookOf(g, root).word,
    });
    const scene = bestFit(
      ([1, 2] as const).map((columns) =>
        around(ctx, center, groups, columns, people),
      ),
    );
    const outside = groups
      .flatMap((x) => x.nodes)
      .filter((n) => !g.node(n.id)).length;
    const total = groups.reduce((sum, x) => sum + x.nodes.length, 0);
    return {
      scene,
      lines: { solid: 'связь; цвет — как у соседа' },
      brief: {
        lead: `${count(total, 'связь', 'связи', 'связей')}. Слева — что опирается на «${root.label}», справа — на что опирается оно само. Двойной щелчок по соседу — уже его связи.`,
        sections: groups.flatMap((x) =>
          section(
            wordsOf(ctx, x),
            x.nodes.map((n) =>
              item(n, ctx.dev ? shortId(n.id) : hintOf(g, n, people)),
            ),
          ),
        ),
        caveats: [
          'Связи — те, что объявлены в коде. Чего код не объявил, граф не видит.',
          ...(outside > 0
            ? [
                `${count(outside, 'сосед', 'соседа', 'соседей')} вне этого графа: известно только имя.`,
              ]
            : []),
        ],
      },
    };
  },
};

/** Из двух раскладок — та, что на экране крупнее. */
function bestFit(scenes: readonly Scene[]): Scene {
  const scale = ({ nodes }: Scene): number => {
    const span = (at: 'x' | 'y', size: 'w' | 'h'): number =>
      Math.max(...nodes.map((n) => n[at] + n[size] / 2)) -
      Math.min(...nodes.map((n) => n[at] - n[size] / 2));
    return Math.min(1000 / span('x', 'w'), 700 / span('y', 'h'), 1);
  };
  return scenes.reduce((a, b) => (scale(b) > scale(a) * 1.02 ? b : a));
}

/** Сколько соседей показать в рамке: чем больше длинных рамок рядом, тем меньше. */
function capOf(groups: readonly NeighbourGroup[]): number {
  const long = groups.filter((x) => x.nodes.length > 4);
  if (long.length > 2) return 3;
  const [a, b] = long;
  return a && b && a.direction === b.direction ? 5 : 9;
}

/** Узел в середине, соседи — рамками по виду связи. */
function around(
  ctx: LensContext,
  center: SceneNode,
  groups: readonly NeighbourGroup[],
  columns: 1 | 2,
  people: readonly Audience[],
): Scene {
  const nodes: SceneNode[] = [center];
  const edges: SceneEdge[] = [];
  const bands: Band[] = [];
  const cap = capOf(groups);
  const seen = new Set([center.key]);
  for (const [direction, side] of [
    ['in', -1],
    ['out', 1],
  ] as const) {
    const frames = groups
      .filter((x) => x.direction === direction)
      .map((group) => {
        const chip = headOf(ctx, group);
        const cards = cardsOf(ctx, group, chip.key, {
          cap,
          w: CARD_W[columns],
          people,
          seen,
        });
        return {
          chip,
          frame: framed({
            key: `box:${chip.key}`,
            chip,
            cards,
            columns: cards.length > 3 ? columns : 1,
            inner: ROOT_W / 2 + GUTTER[columns],
            tone: (c) => c.role,
            inward: side < 0,
          }),
        };
      });
    let y =
      -frames.reduce(
        (sum, { frame }) => sum + frame.h + FRAME_GAP,
        -FRAME_GAP,
      ) / 2;
    for (const { chip, frame } of frames) {
      const placed = frame.place(side, y + frame.h / 2);
      y += frame.h + FRAME_GAP;
      nodes.push(...placed.nodes);
      bands.push(...placed.bands);
      edges.push(...placed.edges, {
        key: `${chip.key}|${center.key}`,
        from: side < 0 ? chip.key : center.key,
        to: side < 0 ? center.key : chip.key,
        role: 'plain',
        style: 'side',
        arrow: true,
        width: 2,
      });
    }
  }
  return { nodes, edges, bands, trace: 'path' };
}

/** Вид связи словами; разработчику — и имя вида, если это вид графа. */
function wordsOf(
  ctx: LensContext,
  { kind, direction }: NeighbourGroup,
): string {
  const words = edgeWords(ctx.g, kind, direction);
  const own = ['parent', 'children'].includes(kind);
  return ctx.dev && !own ? `${words} (${kind})` : words;
}

/** Заголовок рамки: какая связь и сколько соседей. */
function headOf(ctx: LensContext, group: NeighbourGroup): SceneNode {
  const { kind, direction, nodes } = group;
  const title = `${wordsOf(ctx, group)} · ${nodes.length}`;
  return {
    key: `kind:${direction}:${kind}`,
    x: 0,
    y: 0,
    w: Math.ceil(ctx.measure(title, 15)) + 20,
    h: 26,
    shape: 'chip',
    role: 'plain',
    title,
  };
}

interface CardsSpec {
  /** Сколько соседей показать до «Показать ещё». */
  readonly cap: number;
  readonly w: number;
  readonly people: readonly Audience[];
  /** Ключи, уже занятые на рисунке. */
  readonly seen: Set<string>;
}

function cardsOf(
  ctx: LensContext,
  group: NeighbourGroup,
  hub: string,
  { cap, w, people, seen }: CardsSpec,
): SceneNode[] {
  const all = group.nodes;
  const shown =
    ctx.expanded.has(hub) || all.length <= cap + 1 ? all : all.slice(0, cap);
  const cards = shown.map((n) => {
    // Сосед по двум связям стоит в двух рамках: ключ второго — свой.
    const key = seen.has(n.id) ? `${hub}:${n.id}` : n.id;
    seen.add(n.id);
    return card(ctx, n, {
      key,
      w,
      dense: true,
      sub: hintOf(ctx.g, n, people),
      loose: !ctx.g.node(n.id),
    });
  });
  if (shown.length === all.length) return cards;
  return [
    ...cards,
    {
      key: `more:${hub}`,
      x: 0,
      y: 0,
      w,
      h: 28,
      shape: 'chip',
      role: 'plain',
      title: `Показать ещё ${all.length - shown.length}`,
      loose: true,
    },
  ];
}
