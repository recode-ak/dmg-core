import type {
  Band,
  Point,
  Role,
  SceneEdge,
  SceneNode,
} from '../scene/scene.types';

export interface Placement {
  readonly nodes: readonly SceneNode[];
  readonly edges: readonly SceneEdge[];
  readonly bands: readonly Band[];
}

/** Рамка сбоку от середины: фишка-заголовок, под ней карточки, от фишки к ним — ветки. */
export interface FrameSpec {
  /** Ключ рамки. */
  readonly key: string;
  readonly chip: SceneNode;
  /** Карточки одной ширины. */
  readonly cards: readonly SceneNode[];
  readonly columns: 1 | 2;
  /** От середины рисунка до рамки. */
  readonly inner: number;
  readonly tone: (card: SceneNode) => Role;
  /** Ветки идут к фишке, а не от неё. */
  readonly inward?: boolean;
}

export interface Framed {
  readonly w: number;
  readonly h: number;
  /** `side` — слева (−1) или справа (1), `y` — середина рамки. */
  place(side: number, y: number): Placement;
}

export const FRAME_PAD = 10;
const ROW_GAP = 5;
const STEM = 24;

export function framed(spec: FrameSpec): Framed {
  const { key, chip, cards, columns, inner, tone, inward } = spec;
  const cardW = Math.max(...cards.map((c) => c.w));
  const rows: SceneNode[][] = [];
  for (let i = 0; i < cards.length; i += columns)
    rows.push(cards.slice(i, i + columns));
  const heights = rows.map((row) => Math.max(...row.map((c) => c.h)));
  const h =
    FRAME_PAD * 2 +
    chip.h +
    heights.reduce((sum, row) => sum + row + ROW_GAP, 4);
  const w = 2 * FRAME_PAD + STEM + Math.max(columns * cardW, chip.w - STEM);
  return {
    w,
    h,
    place(side, y) {
      const top = y - h / 2;
      const at = (offset: number): number => side * (inner + offset);
      const chipY = top + FRAME_PAD + chip.h / 2;
      // Ствол: у двух столбцов — между ними, у одного — со стороны середины.
      const stem = at(FRAME_PAD + STEM / 2 + (columns - 1) * cardW);
      const edgeOfChip = at(FRAME_PAD + chip.w);
      // Ствол дальше фишки — ветка выходит из её бока, иначе — из низа.
      const bend: Point[] =
        Math.abs(stem) > Math.abs(edgeOfChip)
          ? [
              [edgeOfChip, chipY],
              [stem, chipY],
            ]
          : [[stem, chipY + chip.h / 2]];
      const nodes: SceneNode[] = [
        { ...chip, x: at(FRAME_PAD + chip.w / 2), y: chipY },
      ];
      const edges: SceneEdge[] = [];
      let rowTop = top + FRAME_PAD + chip.h + 4 + ROW_GAP;
      rows.forEach((row, r) => {
        const rowY = rowTop + (heights[r] ?? 0) / 2;
        rowTop += (heights[r] ?? 0) + ROW_GAP;
        row.forEach((c, i) => {
          const near = columns === 2 && i === 0;
          const x = at(
            near
              ? FRAME_PAD + cardW / 2
              : FRAME_PAD + STEM + (columns - 0.5) * cardW,
          );
          nodes.push({ ...c, x, y: rowY });
          const points: Point[] = [
            ...bend,
            [stem, rowY],
            [x + ((near ? side : -side) * cardW) / 2, rowY],
          ];
          edges.push({
            key: `${chip.key}>${c.key}`,
            from: inward ? c.key : chip.key,
            to: inward ? chip.key : c.key,
            role: tone(c),
            style: 'lane',
            points: inward ? points.reverse() : points,
            quiet: true,
            width: 1.5,
          });
        });
      });
      const x = side < 0 ? -inner - w : inner;
      return {
        nodes,
        edges,
        bands: [{ key, x, y: top, w, h, title: '', kind: 'box' }],
      };
    },
  };
}
