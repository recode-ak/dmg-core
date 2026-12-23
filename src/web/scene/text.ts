/** Размеры текста внутри узлов — общие для раскладки и холста. */
import { type Measure, wrap } from './layout';
import type { SceneNode } from './scene.types';

export type MeasureAt = (text: string, px: number, bold?: boolean) => number;

export const TITLE = 15;
export const SUB = 13;
export const MAIN = 17;
export const GLYPH = 22;
export const PAD = 9;

export interface NodeText {
  readonly title: readonly string[];
  readonly sub: readonly string[];
  readonly px: number;
  readonly line: number;
  readonly subLine: number;
}

type Texted = Pick<
  SceneNode,
  'title' | 'sub' | 'w' | 'shape' | 'main' | 'glyph' | 'mark' | 'dense'
>;

export function nodeText(node: Texted, measure: MeasureAt): NodeText {
  const at =
    (px: number, bold = false): Measure =>
    (text) =>
      measure(text, px, bold);
  const px = node.main ? MAIN : TITLE;
  const room = textRoom(node);
  const lines = linesFor(node);
  return {
    title: wrap(
      node.title,
      room,
      lines,
      at(px, node.main || node.shape === 'hub'),
    ),
    sub: node.sub ? wrap(node.sub, room, 2, at(SUB)) : [],
    px,
    line: px + (node.dense ? 2 : 3),
    subLine: SUB + (node.dense ? 1 : 3),
  };
}

/** Подпись под кругом ничем не ограничена, в карточке и фишке места меньше. */
function linesFor({ shape, dense }: Texted): number {
  if (shape === 'planet') return 5;
  if (shape === 'chip') return 2;
  return shape === 'card' && !dense ? 4 : 3;
}

function textRoom({ w, shape, glyph, mark }: Texted): number {
  if (shape === 'planet') return Math.max(w * 1.6, 104);
  if (shape === 'hub') return w * 0.82;
  return w - 2 * PAD - ((glyph || mark) && shape !== 'end' ? GLYPH + 7 : 0);
}

/** Высота узла под его текст. */
export function heightFor(node: Texted, measure: MeasureAt, min = 38): number {
  const text = nodeText(node, measure);
  const pad = node.dense ? 3 : node.shape === 'chip' ? 5 : PAD;
  return Math.max(
    min,
    text.title.length * text.line +
      text.sub.length * text.subLine +
      2 * pad -
      2,
  );
}
