import { along, clamp } from '../../scene/curves';
import { wrap } from '../../scene/layout';
import type { Camera, Frame } from '../../scene/live.types';
import type { Band, Point, SceneEdge, Way } from '../../scene/scene.types';
import type { Pen } from './pen';

/** Где подпись ищет место: доли длины линии, потом сдвиги от середины. */
const LABEL_AT = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74];
const LABEL_SHIFT = [-26, 26, -48, 48];

/** Чем рамка связана с выбранным — вместо её приписки. */
export interface BandMark {
  readonly text: string;
  readonly way: Way | undefined;
}

/** Рисует то, что под узлами: сетку, полосы, линии и подписи линий. */
export class LinePainter {
  constructor(private readonly pen: Pen) {}

  dots({ x, y, k }: Camera, size: { w: number; h: number }): void {
    let step = 26 * k;
    while (step < 18) step *= 2;
    while (step > 46) step /= 2;
    const { ctx, theme } = this.pen;
    ctx.fillStyle = theme.dot;
    for (let i = ((x % step) + step) % step; i < size.w; i += step) {
      for (let j = ((y % step) + step) % step; j < size.h; j += step) {
        ctx.fillRect(i - 0.75, j - 0.75, 1.5, 1.5);
      }
    }
  }

  band(band: Band, alpha: number, picked: boolean, mark?: BandMark): void {
    const { ctx, theme } = this.pen;
    const role = theme.roles[band.role ?? 'plain'];
    if (band.kind !== 'head') {
      ctx.globalAlpha = alpha * (band.kind === 'lane' ? 0.62 : 1);
      ctx.beginPath();
      ctx.roundRect(
        band.x,
        band.y,
        band.w,
        band.h,
        band.kind === 'box' ? 16 : 20,
      );
      ctx.fillStyle = band.kind === 'box' ? theme.box : role.tint;
      ctx.fill();
      if (band.main && picked) {
        ctx.strokeStyle = theme.ink;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = alpha;
    const quiet = band.role === 'data' && band.kind === 'box';
    const ink = band.main ? theme.ink : quiet ? theme.soft : role.line;
    ctx.fillStyle = ink;
    ctx.textBaseline = 'middle';
    ctx.textAlign = band.kind === 'head' ? 'center' : 'left';
    const at = band.kind === 'head' ? band.x + band.w / 2 : band.x + 14;
    const room = band.kind === 'box' ? band.w - 22 : Number.POSITIVE_INFINITY;
    const wide = (text: string) => this.pen.measure(text, 15, true);
    const title = wrap(band.title, room, 1, wide)[0] ?? '';
    const shift = wide(title) + 12;
    this.pen.font(15, true);
    const line = band.foot ? band.y + band.h - 17 : band.y + 17;
    ctx.fillText(title, at, line);
    const note = mark?.text ?? band.note;
    if (note) {
      this.pen.font(14);
      ctx.fillStyle = band.main ? theme.soft : ink;
      if (mark) ctx.fillStyle = theme.ways[mark.way === 'out' ? 'out' : 'in'];
      ctx.fillText(note, at + shift, line);
    }
    ctx.globalAlpha = 1;
  }

  /** Просвет под стволом: видно, что он проходит над линиями, а не сходится с ними. */
  bridge(points: readonly Point[], alpha: number): void {
    const { ctx, theme } = this.pen;
    ctx.globalAlpha = Math.min(1, alpha * 1.4);
    ctx.strokeStyle = theme.paper;
    ctx.lineWidth = 8;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    // Дальше третьей точки ствол входит в полосу, а у неё свой фон.
    for (const [x, y] of points.slice(0, 3)) ctx.lineTo(x, y);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  edge(
    edge: SceneEdge,
    points: readonly Point[],
    alpha: number,
    lit: boolean,
  ): void {
    if (alpha < 0.01) return;
    const { ctx, theme } = this.pen;
    const color = theme.roles[edge.role].line;
    const width = (edge.width ?? 1.8) + (lit ? 0.9 : 0);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.setLineDash(edge.soft ? [5, 5] : []);
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.stroke();
    ctx.setLineDash([]);
    if (edge.arrow) this.arrow(points, 6 + width * 0.9, color);
    ctx.globalAlpha = 1;
  }

  /** Огонёк, бегущий по линии: `at` — доля пути. */
  comet(
    edge: SceneEdge,
    points: readonly Point[],
    at: number,
    alpha: number,
  ): void {
    const { ctx, theme } = this.pen;
    ctx.fillStyle = theme.roles[edge.role].line;
    for (let i = 0; i < 5; i++) {
      const [x, y] = along(points, clamp(at - i * 0.03));
      ctx.globalAlpha = alpha * (1 - i * 0.19);
      ctx.beginPath();
      ctx.arc(x, y, 4.4 - i * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /** Подпись линии на первом свободном месте вдоль неё; отдаёт занятое. */
  label(
    edge: SceneEdge,
    points: readonly Point[],
    alpha: number,
    lit: boolean,
    taken: readonly Frame[],
  ): Frame {
    const lines = (edge.label ?? '').split('\n');
    const { ctx, theme, measure } = this.pen;
    const px = 14;
    const w = Math.max(...lines.map((line) => measure(line, px))) + 14;
    const h = lines.length * 16 + 4;
    const beside = edge.style !== 'bend';
    const free = ([x, y]: Point): boolean =>
      !taken.some(
        (f) =>
          Math.abs(f.x - x) < (f.w + w) / 2 &&
          Math.abs(f.y - y) < (f.h + h) / 2,
      );
    const middle = along(points, 0.5);
    const spots = beside
      ? [middle]
      : [
          ...LABEL_AT.map((at) => along(points, at)),
          ...LABEL_SHIFT.map((dy): Point => [middle[0], middle[1] + dy]),
        ];
    const [x, y] = spots.find(free) ?? middle;
    const left = beside ? x + 9 : x - w / 2;
    ctx.globalAlpha = lit ? 1 : Math.min(1, alpha * 1.4);
    ctx.fillStyle = theme.paper;
    ctx.beginPath();
    ctx.roundRect(left, y - h / 2, w, h, 6);
    ctx.fill();
    ctx.fillStyle = lit || beside ? theme.ink : theme.soft;
    this.pen.font(px);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const [i, line] of lines.entries()) {
      ctx.fillText(line, left + 7, y - h / 2 + 10.5 + i * 16);
    }
    ctx.globalAlpha = 1;
    return { x: left + w / 2, y, w, h, a: 1 };
  }

  private arrow(points: readonly Point[], size: number, color: string): void {
    const end = points.at(-1);
    const before = points.at(-3) ?? points[0];
    if (!end || !before) return;
    const { ctx } = this.pen;
    const turn = Math.atan2(end[1] - before[1], end[0] - before[0]);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(end[0], end[1]);
    for (const side of [-0.42, 0.42]) {
      ctx.lineTo(
        end[0] - size * Math.cos(turn + side),
        end[1] - size * Math.sin(turn + side),
      );
    }
    ctx.fill();
  }
}
