import { Graph, layout } from '@dagrejs/dagre';
import type { Box, Placed } from './layout';
import type { Point } from './scene.types';

/** Узел раскладки; `members` — рамка: внутри свои узлы, поставленные заранее. */
export interface RankedBox extends Box {
  readonly members?: readonly (Box & Placed)[];
}

/** Связь раскладки; `label` — место под подпись на линии. */
export interface RankedLink {
  readonly key: string;
  readonly from: string;
  readonly to: string;
  readonly label?: { readonly w: number; readonly h: number };
}

export interface RankedOptions {
  /** Куда идут слои: вправо или вниз. */
  readonly flow: 'right' | 'down';
  /** Просвет между соседями в слое. */
  readonly gap: number;
  /** Просвет между слоями: половина — до подписи, половина — после. */
  readonly rankGap: number;
  /** Просвет между линиями. */
  readonly lineGap?: number;
}

/** Линия по точкам; с подписью — две части: до неё и после. */
export interface Route {
  readonly parts: readonly (readonly Point[])[];
  readonly label?: Placed;
}

export interface Ranked {
  readonly at: ReadonlyMap<string, Placed>;
  readonly routes: ReadonlyMap<string, Route>;
}

/** Точка в осях слоёв: `u` — вдоль хода, `v` — поперёк. */
interface Uv {
  readonly u: number;
  readonly v: number;
}

interface Column {
  readonly u: number;
  /** Половина самого широкого узла слоя: столько линия идёт мимо прямо. */
  half: number;
}

/**
 * Раскладка слоями (dagre): линии обходят узлы, подпись занимает своё место, а
 * ход туда и обратно — две разные линии.
 * @see src/web/scene/ranked.test.ts
 */
export function ranked(
  boxes: readonly RankedBox[],
  links: readonly RankedLink[],
  { flow, gap, rankGap, lineGap = 22 }: RankedOptions,
): Ranked {
  const g = new Graph({ multigraph: true });
  g.setGraph({
    rankdir: flow === 'right' ? 'LR' : 'TB',
    nodesep: gap,
    ranksep: rankGap,
    edgesep: lineGap,
  });
  for (const { key, w, h } of boxes) g.setNode(key, { width: w, height: h });
  const home = new Map(
    boxes.flatMap((b) => (b.members ?? []).map((m) => [m.key, b.key])),
  );
  const outer = (key: string): string => home.get(key) ?? key;
  const back = backward(
    boxes.map((b) => b.key),
    links.map((l) => ({ ...l, from: outer(l.from), to: outer(l.to) })),
  );
  // Обратный ход раскладка видит прямым, а рисуем его в свою сторону.
  const ends = (l: RankedLink): [string, string] =>
    back.has(l.key)
      ? [outer(l.to), outer(l.from)]
      : [outer(l.from), outer(l.to)];
  for (const link of links)
    g.setEdge(
      ...ends(link),
      {
        width: link.label?.w ?? 0,
        height: link.label?.h ?? 0,
        labelpos: 'c',
      },
      link.key,
    );
  layout(g);

  const right = flow === 'right';
  const uv = (p: Placed): Uv =>
    right ? { u: p.x, v: p.y } : { u: p.y, v: p.x };
  const xy = ({ u, v }: Uv): Point => (right ? [u, v] : [v, u]);
  const size = (box: { w: number; h: number }): Uv =>
    right ? { u: box.w, v: box.h } : { u: box.h, v: box.w };

  const at = new Map<string, Placed>();
  const columns: Column[] = [];
  for (const box of boxes) {
    const { x = 0, y = 0 } = g.node(box.key) as Partial<Placed>;
    at.set(box.key, { x, y });
    for (const m of box.members ?? [])
      at.set(m.key, { x: x + m.x, y: y + m.y });
    const { u } = uv({ x, y });
    const column = columns.find((c) => Math.abs(c.u - u) < 1);
    const half = size(box).u / 2;
    if (column) column.half = Math.max(column.half, half);
    else columns.push({ u, half });
  }

  const center = (key: string): Uv => uv(at.get(key) ?? { x: 0, y: 0 });
  const labelled = links.some((l) => l.label);
  const drafts = links.map((link): Draft => {
    const edge = g.edge(...ends(link), link.key) as {
      points?: Placed[];
      x?: number;
      y?: number;
    };
    const inner = (edge.points ?? [])
      .slice(1, -1)
      .map(uv)
      // Без подписей изгиб между слоями не нужен: линия и так ложится плавно.
      .filter((p) => labelled || columnAt(columns, p));
    const label =
      link.label && edge.x !== undefined && edge.y !== undefined
        ? { x: edge.x, y: edge.y }
        : undefined;
    return {
      link,
      inner: back.has(link.key) ? inner.reverse() : inner,
      ...(label ? { label } : {}),
    };
  });
  untangle(drafts, outer, (l) => center(l.from).v + center(l.to).v);

  const ports = portsOf(
    boxes.flatMap((b): readonly Box[] => b.members ?? [b]),
    drafts,
    center,
    size,
  );
  const routes = new Map<string, Route>();
  for (const { link, inner, label } of drafts) {
    const start = ports.get(`${link.key}:from`);
    const end = ports.get(`${link.key}:to`);
    if (!start || !end) continue;
    const left = start.u > end.u;
    const held = inner.flatMap((p) => hold(p, columns, left));
    if (!label || !link.label) {
      routes.set(link.key, {
        parts: [smooth([start, ...held, end]).map(xy)],
      });
      continue;
    }
    const mid = uv(label);
    const half = (size(link.label).u / 2) * (left ? -1 : 1);
    const before = held.filter((p) =>
      left ? p.u > mid.u + 1 : p.u < mid.u - 1,
    );
    const after = held.filter((p) =>
      left ? p.u < mid.u - 1 : p.u > mid.u + 1,
    );
    routes.set(link.key, {
      parts: [
        smooth([start, ...before, { u: mid.u - half, v: mid.v }]).map(xy),
        smooth([{ u: mid.u + half, v: mid.v }, ...after, end]).map(xy),
      ],
      label,
    });
  }
  return { at, routes };
}

/** Мимо слоя с узлами линия идёт прямо, иначе срежет угол соседа. */
function hold(p: Uv, columns: readonly Column[], left: boolean): Uv[] {
  const column = columnAt(columns, p);
  if (!column) return [p];
  const half = left ? -column.half : column.half;
  return [
    { u: p.u - half, v: p.v },
    { u: p.u + half, v: p.v },
  ];
}

function columnAt(columns: readonly Column[], p: Uv): Column | undefined {
  return columns.find((c) => Math.abs(c.u - p.u) < 1);
}

/** Связи, замыкающие круг, если обходить от начал: на рисунке они идут назад. */
function backward(
  keys: readonly string[],
  links: readonly RankedLink[],
): Set<string> {
  const back = new Set<string>();
  const state = new Map<string, 'open' | 'done'>();
  const visit = (key: string): void => {
    state.set(key, 'open');
    for (const link of links) {
      if (link.from !== key) continue;
      if (state.get(link.to) === 'open') back.add(link.key);
      else if (!state.has(link.to)) visit(link.to);
    }
    state.set(key, 'done');
  };
  const starts = keys.filter(
    (k, i) => i === 0 || !links.some((l) => l.to === k),
  );
  for (const key of [...starts, ...keys]) if (!state.has(key)) visit(key);
  return back;
}

interface Draft {
  readonly link: RankedLink;
  inner: readonly Uv[];
  label?: Placed;
}

/** Линии между одной парой рамок — в том же порядке, что и узлы внутри. */
function untangle(
  drafts: readonly Draft[],
  outer: (key: string) => string,
  place: (link: RankedLink) => number,
): void {
  const pairs = Map.groupBy(
    drafts.filter((d) => d.inner.length > 0),
    (d) => `${outer(d.link.from)}>${outer(d.link.to)}`,
  );
  for (const same of pairs.values()) {
    const tracks = same
      .map(({ inner, label }) => ({ inner, label }))
      .sort((a, b) => (a.inner[0]?.v ?? 0) - (b.inner[0]?.v ?? 0));
    [...same]
      .sort((a, b) => place(a.link) - place(b.link))
      .forEach((draft, i) => {
        const track = tracks[i];
        if (!track) return;
        draft.inner = track.inner;
        if (track.label) draft.label = track.label;
      });
  }
}

/** Концы линий на грани узла — порознь и в том порядке, в каком линии расходятся. */
function portsOf(
  boxes: readonly Box[],
  drafts: readonly Draft[],
  center: (key: string) => Uv,
  size: (box: Box) => Uv,
): Map<string, Uv> {
  const ports = new Map<string, Uv>();
  for (const box of boxes) {
    const c = center(box.key);
    const { u: long, v: wide } = size(box);
    const ends = drafts.flatMap(({ link, inner }) => [
      ...(link.from === box.key
        ? [{ key: `${link.key}:from`, next: inner[0] ?? center(link.to) }]
        : []),
      ...(link.to === box.key
        ? [{ key: `${link.key}:to`, next: inner.at(-1) ?? center(link.from) }]
        : []),
    ]);
    for (const side of [-1, 1]) {
      const own = ends
        .filter((e) => (e.next.u >= c.u ? 1 : -1) === side)
        .sort((a, b) => a.next.v - b.next.v);
      const step = Math.min(26, (wide * 0.74) / Math.max(1, own.length - 1));
      own.forEach((e, i) => {
        ports.set(e.key, {
          u: c.u + (side * long) / 2,
          v: c.v + (i - (own.length - 1) / 2) * step,
        });
      });
    }
  }
  return ports;
}

const STEPS = 14;

/** Плавная линия через точки: не выходит за них поперёк и подходит к узлу прямо. */
function smooth(points: readonly Uv[]): Uv[] {
  const line = points.filter(
    (p, i) => i === 0 || Math.abs(p.u - (points[i - 1]?.u ?? 0)) > 0.5,
  );
  const slope = (i: number): number => {
    const a = line[i];
    const b = line[i + 1];
    return a && b ? (b.v - a.v) / (b.u - a.u) : 0;
  };
  // Монотонный сплайн: где соседние наклоны спорят, касательная ровная.
  const tangent = line.map((_, i) => {
    if (i === 0 || i === line.length - 1) return 0;
    const before = slope(i - 1);
    const after = slope(i);
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
  return line.flatMap((a, i): Uv[] => {
    const b = line[i + 1];
    if (!b) return [a];
    if (Math.abs(a.v - b.v) < 0.01) return [a];
    const span = b.u - a.u;
    const [ma, mb] = [tangent[i] ?? 0, tangent[i + 1] ?? 0];
    return Array.from({ length: STEPS }, (_, k) => {
      const t = k / STEPS;
      const [t2, t3] = [t * t, t * t * t];
      return {
        u: a.u + span * t,
        v:
          (2 * t3 - 3 * t2 + 1) * a.v +
          (t3 - 2 * t2 + t) * span * ma +
          (3 * t2 - 2 * t3) * b.v +
          (t3 - t2) * span * mb,
      };
    });
  });
}
