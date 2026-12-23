import { changers } from '../graph/changers';
import { NODE } from '../graph/kinds';
import type { WebNode } from '../graph/web-graph.types';
import type { Band, Point, SceneNode } from '../scene/scene.types';
import { nodeText } from '../scene/text';
import type { LensContext } from './lens.types';

/** Середина карты: модули — рамки, данные — круги внутри, над кругами — проход для линий. */
export const CORE_W = 470;
const CELL = 108;
const COLS = 4;
const GAP = 14;
const HEAD = 28;
/** Проход над кругами одной строки: по нему линии идут к дальним, не задевая ближних. */
const LANE = 16;
const TRACK = 3;
/** Кольцо и поле вокруг круга. */
const RING = 7;
/** За сколько до круга линия сходит с прохода. */
const DROP = 16;

/** Кому линии к данным ближе: середина тех, кто их меняет. */
export interface Pull {
  x(ids: readonly string[]): number;
  y(ids: readonly string[]): number;
}

/** Круг, проход над его строкой и плашка, в которой он стоит. */
interface Seat {
  readonly node: SceneNode;
  readonly line: string;
  readonly lane: number;
  readonly box: Band;
}

export interface MapCore {
  readonly nodes: readonly SceneNode[];
  readonly bands: readonly Band[];
  /** Места обхода для линии к данным с края `side`: −1 слева, 1 справа. */
  via(id: string, side: -1 | 1): readonly Point[];
}

interface Frame {
  readonly node: WebNode;
  readonly w: number;
  /** Строки кругов. */
  readonly lines: readonly (readonly SceneNode[])[];
}

/** Данные всего приложения; `height` — высота краёв, вдоль которых середина ложится. */
export function mapCore(ctx: LensContext, height: number, pull: Pull): MapCore {
  const rows = rowsOf(framesOf(ctx, pull))
    .map((row) => row.sort((a, b) => pull.x(idsOf(a)) - pull.x(idsOf(b))))
    .sort((a, b) => pull.y(a.flatMap(idsOf)) - pull.y(b.flatMap(idsOf)));
  const sized = rows.map((row) => ({ row, lines: linesOf(ctx, row) }));
  const tall = (lines: readonly Line[]): number =>
    HEAD + lines.reduce((sum, line) => sum + line.h, 0);
  const total = sized.reduce((sum, r) => sum + tall(r.lines) + GAP, -GAP);
  // Длинные края не утаскивают данные за первый кадр.
  let y = Math.max(0, (Math.min(height, 1000) - total) / 2);
  const nodes: SceneNode[] = [];
  const bands: Band[] = [];
  const seats: Seat[] = [];
  for (const { row, lines } of sized) {
    let x = -row.reduce((sum, f) => sum + f.w + GAP, -GAP) / 2;
    for (const frame of row) {
      const box: Band = {
        key: `data:${frame.node.id}`,
        id: frame.node.id,
        x,
        y,
        w: frame.w,
        h: tall(lines),
        title: frame.node.label,
        kind: 'box',
        role: 'data',
      };
      bands.push(box);
      let top = y + HEAD;
      frame.lines.forEach((circles, l) => {
        circles.forEach((circle, i) => {
          const node = {
            ...circle,
            x: x + frame.w / 2 + (i - (circles.length - 1) / 2) * CELL,
            y: top + LANE + RING + (lines[l]?.r ?? 0),
          };
          nodes.push(node);
          seats.push({ node, line: `${y}/${l}`, lane: top, box });
        });
        top += lines[l]?.h ?? 0;
      });
      x += frame.w + GAP;
    }
    y += tall(lines) + GAP;
  }
  return { nodes, bands, via: (id, side) => viaOf(seats, id, side) };
}

/**
 * Ближний к краю круг берёт линию прямо, к дальнему она идёт проходом над
 * строкой, а мимо чужих плашек — просветом между ними.
 */
function viaOf(
  seats: readonly Seat[],
  id: string,
  side: -1 | 1,
): readonly Point[] {
  const seat = seats.find((s) => s.node.key === id);
  if (!seat) return [];
  const { node, line, lane, box } = seat;
  const edge = (side * CORE_W) / 2;
  const nearer = seats.filter(
    (s) => s.line === line && (s.node.x - node.x) * side > 0,
  );
  const own = nearer.filter((s) => s.box === box);
  // Дальние — выше: спуск ближнего их не пересекает.
  const y =
    own.length === 0 ? node.y : lane + LANE - TRACK * Math.min(own.length, 4);
  const drop: Point[] =
    own.length === 0 ? [] : [[node.x + side * (node.w / 2 + RING + DROP), y]];
  const isFirst = !seats.some(
    (s) => s.box.y === box.y && (s.box.x - box.x) * side > 0,
  );
  if (isFirst) return [[edge, y], ...drop];
  const roof = box.y - GAP / 2;
  const door = side < 0 ? box.x - GAP / 2 : box.x + box.w + GAP / 2;
  return [[edge, roof], [door, roof], [door, y], ...drop];
}

function framesOf(ctx: LensContext, pull: Pull): Frame[] {
  const { g, measure } = ctx;
  return g.ofKind(NODE.module).flatMap((node): Frame[] => {
    const circles = g
      .children(node.id, NODE.aggregate)
      .map((data) => circleOf(ctx, data))
      .sort((a, b) => b.w - a.w);
    if (circles.length === 0) return [];
    const cols = Math.min(COLS, circles.length);
    const lines = Array.from(
      { length: Math.ceil(circles.length / cols) },
      (_, i) =>
        circles
          .slice(i * cols, (i + 1) * cols)
          .sort((a, b) => pull.x([a.key]) - pull.x([b.key])),
    );
    const title = measure(node.label, 15, true) + 32;
    const w = Math.min(CORE_W, Math.max(cols * CELL + 16, title));
    return [{ node, w, lines }];
  });
}

/** Круг данных: чем больше способов изменить, тем он крупнее. */
function circleOf({ g }: LensContext, data: WebNode): SceneNode {
  const { people, program, viewers } = changers(g, data.id);
  const ring = [
    { role: 'person' as const, n: people.length },
    { role: 'program' as const, n: program.length },
  ].filter((part) => part.n > 0);
  const n = people.length + program.length;
  const d = 26 + Math.min(38, Math.sqrt(n) * 8.5);
  return {
    key: data.id,
    id: data.id,
    x: 0,
    y: 0,
    w: d,
    h: d,
    shape: 'planet',
    role: 'data',
    title: data.label,
    ...(ring.length > 0 ? { ring } : {}),
    ...(n + viewers.length === 0 ? { pale: true } : {}),
  };
}

interface Line {
  /** Радиус самого большого круга строки. */
  readonly r: number;
  readonly h: number;
}

/** Строки кругов общие у рамок одного ряда: проход над ними один. */
function linesOf(ctx: LensContext, row: readonly Frame[]): Line[] {
  const most = Math.max(...row.map((f) => f.lines.length));
  return Array.from({ length: most }, (_, l) => {
    const circles = row.flatMap((f) => f.lines[l] ?? []);
    const r = Math.max(...circles.map((c) => c.w / 2));
    const under = (c: SceneNode): number => {
      const text = nodeText(c, ctx.measure);
      return c.w / 2 + 8 + text.title.length * text.line;
    };
    return { r, h: LANE + RING + r + Math.max(...circles.map(under)) + 6 };
  });
}

/** Рамки по рядам не шире середины: широкие — первыми. */
function rowsOf(frames: readonly Frame[]): Frame[][] {
  const rows: { row: Frame[]; free: number }[] = [];
  for (const frame of [...frames].sort((a, b) => b.w - a.w)) {
    const fits = rows.find((r) => r.free >= frame.w + GAP);
    if (fits) {
      fits.row.push(frame);
      fits.free -= frame.w + GAP;
    } else rows.push({ row: [frame], free: CORE_W - frame.w });
  }
  return rows.map((r) => r.row);
}

function idsOf(frame: Frame): string[] {
  return frame.lines.flat().map((c) => c.key);
}
