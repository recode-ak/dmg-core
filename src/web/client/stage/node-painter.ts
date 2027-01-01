import type { Frame, Live } from '../../scene/live.types';
import type { SceneNode, Way } from '../../scene/scene.types';
import { GLYPH, type NodeText, nodeText, PAD, SUB } from '../../scene/text';
import { GLYPHS } from '../theme';
import type { Pen } from './pen';

/** Как показать узел в этом кадре. */
export interface NodeMood {
  readonly alpha: number;
  readonly dimmed: boolean;
  readonly picked: boolean;
  readonly hovered: boolean;
  /** Знак направления: как узел связан с выбранным. */
  readonly way: Way | undefined;
  /** Масштаб тени: она в пикселях экрана, а не сцены. */
  readonly shade: number;
}

function isRound(node: SceneNode): boolean {
  return node.shape === 'planet' || node.shape === 'hub';
}

/** Рисует узлы: карточки, круги, подписи и знаки. */
export class NodePainter {
  private readonly glyphs = new Map<string, Path2D>();
  private readonly texts = new WeakMap<SceneNode, NodeText>();

  constructor(private readonly pen: Pen) {}

  node({ node, now }: Live, mood: NodeMood): void {
    if (mood.alpha < 0.01) return;
    const { ctx, theme } = this.pen;
    // Погашенный узел просвечивает, но линии сквозь него не видны: под ним бумага.
    if (mood.dimmed && !isRound(node)) {
      ctx.globalAlpha = now.a;
      ctx.beginPath();
      ctx.roundRect(
        now.x - now.w / 2,
        now.y - now.h / 2,
        now.w,
        now.h,
        this.corner(node, now),
      );
      ctx.fillStyle = theme.paper;
      ctx.fill();
    }
    ctx.globalAlpha = mood.alpha * (node.pale && !mood.dimmed ? 0.62 : 1);
    this.body(node, now, mood);
    if (node.ring) this.ring(node.ring, now);
    if (mood.picked || mood.hovered) this.frame(node, now, mood.picked);
    if (now.w / node.w > 0.55) {
      const role = theme.roles[node.role];
      if (node.main || isRound(node)) this.text(node, now, role.on, role.on);
      else if (node.shape === 'end' && !mood.dimmed) {
        this.text(node, now, theme.paper, theme.paper);
      } else this.text(node, now, theme.ink, theme.soft);
    }
    if (mood.way) this.way(mood.way, node, now);
    ctx.globalAlpha = 1;
  }

  private corner(node: SceneNode, { w, h }: Frame): number {
    if (isRound(node)) return Math.min(w, h) / 2;
    if (node.shape === 'end' || node.shape === 'state') return h / 2;
    return node.shape === 'chip' ? 9 : 11;
  }

  private fill(node: SceneNode, dimmed: boolean): string {
    const { theme } = this.pen;
    const role = theme.roles[node.role];
    if (node.main || isRound(node)) return role.fill;
    if (node.shape === 'chip') return theme.box;
    if (node.shape === 'state') return role.tint;
    // Погашенный исход — контур: тёмная заливка вполсилы смотрится пятном.
    return node.shape === 'end' && !dimmed ? theme.ink : theme.card;
  }

  private body(node: SceneNode, now: Frame, mood: NodeMood): void {
    const { shade, dimmed } = mood;
    const { ctx, theme } = this.pen;
    const { x, y, w, h } = now;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - h / 2, w, h, this.corner(node, now));
    if (node.shape === 'card' && !node.loose) {
      ctx.shadowColor = 'rgba(10,30,40,.16)';
      ctx.shadowBlur = 7 * shade;
      ctx.shadowOffsetY = 2 * shade;
    }
    ctx.fillStyle = this.fill(node, dimmed);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    const state = node.shape === 'state';
    const outlined = node.shape === 'chip' || (node.shape === 'end' && dimmed);
    if (!node.loose && !outlined && !state) return;
    ctx.setLineDash(node.loose ? [4, 4] : []);
    ctx.strokeStyle = state ? theme.roles[node.role].line : theme.line;
    ctx.lineWidth = state ? 2 : 1.2;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** Кольцо вокруг круга: доли тех, кто его меняет. */
  private ring(ring: NonNullable<SceneNode['ring']>, now: Frame): void {
    const { ctx, theme } = this.pen;
    const sum = ring.reduce((total, part) => total + part.n, 0);
    const gap = ring.length > 1 ? 0.09 : 0;
    let from = -Math.PI / 2;
    ctx.lineWidth = 4;
    for (const { role, n } of ring) {
      const turn = (n / sum) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(now.x, now.y, now.w / 2 + 4.5, from + gap, from + turn - gap);
      ctx.strokeStyle = theme.roles[role].fill;
      ctx.stroke();
      from += turn;
    }
  }

  private frame(node: SceneNode, now: Frame, picked: boolean): void {
    const { ctx, theme } = this.pen;
    const out = node.ring ? 10 : 4;
    ctx.beginPath();
    ctx.roundRect(
      now.x - now.w / 2 - out,
      now.y - now.h / 2 - out,
      now.w + 2 * out,
      now.h + 2 * out,
      this.corner(node, now) + out,
    );
    ctx.strokeStyle = theme.roles[node.role].line;
    ctx.lineWidth = picked ? 3 : 1.6;
    ctx.stroke();
  }

  /** Обводка и стрелка на правом краю: из узла к выбранному или от него. */
  private way(way: Way, node: SceneNode, now: Frame): void {
    const { ctx, theme } = this.pen;
    const right = now.x + now.w / 2;
    const sides = way === 'both' ? (['in', 'out'] as const) : [way];
    ctx.lineWidth = 2;
    for (const [i, side] of sides.entries()) {
      const out = 1 + i * 2;
      ctx.beginPath();
      ctx.roundRect(
        now.x - now.w / 2 - out,
        now.y - now.h / 2 - out,
        now.w + 2 * out,
        now.h + 2 * out,
        this.corner(node, now) + out,
      );
      ctx.strokeStyle = theme.ways[side];
      ctx.stroke();
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [i, side] of sides.entries()) {
      const y = now.y + (i - (sides.length - 1) / 2) * 13;
      ctx.beginPath();
      ctx.arc(right, y, 8, 0, Math.PI * 2);
      ctx.fillStyle = theme.ways[side];
      ctx.fill();
      const tip = side === 'in' ? 4 : -4;
      ctx.beginPath();
      ctx.moveTo(right - tip, y);
      ctx.lineTo(right + tip, y);
      ctx.moveTo(right + tip / 4, y - 3);
      ctx.lineTo(right + tip, y);
      ctx.lineTo(right + tip / 4, y + 3);
      ctx.strokeStyle = theme.card;
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  }

  private textOf(node: SceneNode): NodeText {
    const known = this.texts.get(node);
    if (known) return known;
    const text = nodeText(node, this.pen.measure);
    this.texts.set(node, text);
    return text;
  }

  private text(node: SceneNode, now: Frame, ink: string, soft: string): void {
    const { ctx, theme } = this.pen;
    const text = this.textOf(node);
    const planet = node.shape === 'planet';
    const total =
      text.title.length * text.line + text.sub.length * text.subLine;
    let top = planet
      ? now.y + now.h / 2 + 17
      : now.y - total / 2 + text.line / 2;
    let at = now.x;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    if (node.shape === 'card') {
      at = now.x - now.w / 2 + PAD;
      if (node.glyph || node.mark) at += this.badge(node, at, now.y);
      ctx.textAlign = 'left';
    }
    this.pen.font(text.px, node.main || node.shape === 'hub');
    ctx.fillStyle = planet ? theme.ink : ink;
    for (const line of text.title) {
      ctx.fillText(line, at, top);
      top += text.line;
    }
    if (text.sub.length === 0) return;
    this.pen.font(SUB, node.shape === 'hub');
    ctx.fillStyle = planet ? theme.soft : soft;
    for (const line of text.sub) {
      ctx.fillText(line, at, top - 1);
      top += text.subLine;
    }
  }

  /** Знак или номер слева от названия; отдаёт занятую ширину. */
  private badge(node: SceneNode, left: number, y: number): number {
    const { ctx, theme } = this.pen;
    const role = theme.roles[node.role];
    const on = node.main ? role.fill : role.on;
    ctx.beginPath();
    ctx.roundRect(left - 1, y - GLYPH / 2, GLYPH, GLYPH, 7);
    ctx.fillStyle = node.main ? role.on : role.fill;
    ctx.fill();
    if (node.glyph) this.glyph(node.glyph, left + 2, y - GLYPH / 2 + 3, on);
    else if (node.mark) {
      ctx.textAlign = 'center';
      this.pen.font(14, true);
      ctx.fillStyle = on;
      ctx.fillText(node.mark, left - 1 + GLYPH / 2, y + 0.5);
    }
    return GLYPH + 6;
  }

  private glyph(
    name: keyof typeof GLYPHS,
    x: number,
    y: number,
    color: string,
  ): void {
    const { ctx } = this.pen;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.7;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [how, d] of GLYPHS[name]) {
      const path = this.glyphs.get(d) ?? new Path2D(d);
      this.glyphs.set(d, path);
      if (how === 'f') ctx.fill(path);
      else ctx.stroke(path);
    }
    ctx.restore();
  }
}
