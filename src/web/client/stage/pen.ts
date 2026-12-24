import type { MeasureAt } from '../../scene/text';
import { LIGHT, type Theme } from '../theme';

const FONT = '"Roboto Condensed", "Arial Narrow", sans-serif';

/** Холст с темой и шрифтом: общее для всех, кто рисует. */
export class Pen {
  theme: Theme = LIGHT;
  readonly ctx: CanvasRenderingContext2D;
  private readonly widths = new Map<string, number>();

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Браузер не даёт Canvas 2D');
    this.ctx = ctx;
    this.even();
  }

  /** Ровные промежутки букв при любом масштабе; размер холста это сбрасывает. */
  even(): void {
    this.ctx.textRendering = 'geometricPrecision';
  }

  font(px: number, bold = false): void {
    this.ctx.font = `${bold ? 700 : 400} ${px}px ${FONT}`;
  }

  readonly measure: MeasureAt = (text, px, bold = false) => {
    const key = `${bold ? 'b' : ''}${px}|${text}`;
    const known = this.widths.get(key);
    if (known !== undefined) return known;
    this.font(px, bold);
    const { width } = this.ctx.measureText(text);
    this.widths.set(key, width);
    return width;
  };
}
