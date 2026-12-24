import type { WebNode } from '../graph/web-graph.types';
import { halves } from '../scene/layout';
import type { Band, SceneNode } from '../scene/scene.types';
import { heightFor } from '../scene/text';
import type { LensContext } from './lens.types';
import { shortId } from './lens-kit';
import { lookOf } from './words';

/** Раздел или модуль и то, что в нём делают. */
export interface MapGroup {
  readonly node: WebNode;
  readonly items: readonly WebNode[];
}

export const SIDE_W = 216;
const ROW_GAP = 4;
const BOX_GAP = 10;
const HEAD = 30;
/** Больше карточек на первом кадре — уже не карта, а список. */
const ROOMY = 70;
const SHOWN = 56;
/** Длиннее столбец в первый кадр не входит. */
const TALLEST = 24;

export interface MapSides {
  readonly nodes: readonly SceneNode[];
  readonly bands: readonly Band[];
  readonly height: number;
  /** Дело → узел сцены, от которого идут его линии: своя карточка либо «ещё N». */
  readonly seat: ReadonlyMap<string, SceneNode>;
}

/** Разделы столбцами по краям; `x` — середина правого столбца. */
export function mapSides(
  ctx: LensContext,
  groups: readonly MapGroup[],
  x: number,
  omitted: ReadonlySet<string>,
): MapSides {
  const nodes: SceneNode[] = [];
  const bands: Band[] = [];
  const seat = new Map<string, SceneNode>();
  const all = groups.reduce((sum, group) => sum + group.items.length, 0);
  const cap =
    all > ROOMY
      ? Math.min(TALLEST, Math.max(3, Math.floor(SHOWN / groups.length)))
      : Number.POSITIVE_INFINITY;
  const place = (part: readonly MapGroup[], at: number): number => {
    let y = 0;
    for (const { node, items } of part) {
      const full = ctx.expanded.has(node.id) || items.length <= cap + 1;
      const shown = full ? items : items.slice(0, cap);
      const rest = items.slice(shown.length);
      const cards = shown.map((item) => cardOf(ctx, item, omitted));
      if (rest.length > 0) cards.push(moreOf(node, rest.length));
      let top = y + HEAD;
      const placed = cards.map((c): SceneNode => {
        const middle = top + c.h / 2;
        top += c.h + ROW_GAP;
        return { ...c, x: at, y: middle };
      });
      nodes.push(...placed);
      for (const [i, item] of items.entries()) {
        const own = placed[Math.min(i, placed.length - 1)];
        if (own) seat.set(item.id, own);
      }
      bands.push({
        key: `box:${node.id}`,
        id: node.id,
        x: at - SIDE_W / 2 - 10,
        y,
        w: SIDE_W + 20,
        h: top + ROW_GAP - y,
        title: node.label,
        kind: 'box',
        role: 'person',
      });
      y = top + ROW_GAP + BOX_GAP;
    }
    return y - BOX_GAP;
  };
  const [left, right] = halves(
    groups,
    (group) => Math.min(group.items.length, cap + 1) * 32 + 44,
  );
  const height = Math.max(place(left, -x), place(right, x));
  return { nodes, bands, height, seat };
}

function cardOf(
  ctx: LensContext,
  item: WebNode,
  omitted: ReadonlySet<string>,
): SceneNode {
  const look = lookOf(ctx.g, item);
  const base = {
    key: item.id,
    id: item.id,
    x: 0,
    y: 0,
    w: SIDE_W,
    shape: 'card' as const,
    role: look.role,
    glyph: look.glyph,
    title: item.label,
    dense: true,
    ...(omitted.has(item.id) ? { loose: true, pale: true } : {}),
    ...(ctx.dev ? { sub: shortId(item.id) } : {}),
  };
  return { ...base, h: heightFor(base, ctx.measure, 28) };
}

function moreOf(node: WebNode, n: number): SceneNode {
  return {
    key: `more:${node.id}`,
    x: 0,
    y: 0,
    w: SIDE_W,
    h: 28,
    shape: 'chip',
    role: 'plain',
    title: `Показать ещё ${n}`,
    loose: true,
  };
}
