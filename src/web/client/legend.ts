import type { Glyph } from '../scene/scene.types';
import { DemoNote } from './demo';
import { button, find, h } from './dom';
import { recall, remember } from './memory';
import { GLYPHS } from './theme';

/** Строка легенды: пятно цвета, значок, стрелка или линия — и что они значат. */
export interface LegendLine {
  /** Цвет; нет — бывает любого. */
  readonly role?: string;
  readonly glyph?: Glyph;
  readonly arrow?: string;
  readonly line?: 'solid' | 'dashed';
  /** Линия со стрелкой на конце. */
  readonly tip?: boolean;
  readonly text: string;
}

/** Место под строку легенды и кнопки масштаба, px. */
const ROW = 44;
/** Закреплена ли легенда — помнит браузер. */
const PINNED = 'dmg-legend-pinned';

/**
 * Легенда под рисунком: строкой — что поместилось, раскрытая — вся, вместе с
 * линиями. Закрытая щелчком мимо, закреплённая остаётся и на других страницах.
 */
export class Legend {
  private readonly demo: DemoNote;
  private readonly row = h('ul');
  private readonly signs = h('ul', { class: 'signs' });
  private readonly lines = h('ul');
  private readonly linesTitle = h('h3', {}, 'Линии');
  private readonly sheet: HTMLElement;
  private readonly details: HTMLDetailsElement;
  private readonly pin: HTMLElement;
  private pinned = recall(PINNED) !== undefined;

  /** `chosen` — что выбрано на рисунке, словами; `onPin` — место под рисунок сменилось. */
  constructor(chosen: () => string | undefined, onPin: () => void) {
    this.demo = new DemoNote(chosen);
    this.pin = button('', () => {
      this.pinned = !this.pinned;
      remember(PINNED, this.pinned ? '1' : undefined);
      this.showPin();
      onPin();
    });
    this.sheet = h(
      'div',
      {},
      h('div', {}, h('h3', {}, 'Цвета и значки'), this.signs),
      h('div', {}, this.linesTitle, this.lines),
      this.pin,
    );
    this.details = h(
      'details',
      { class: 'key' },
      h('summary', {}, 'Легенда'),
      this.sheet,
    ) as HTMLDetailsElement;
    this.details.open = this.pinned;
    this.details.addEventListener('toggle', () => {
      // Закрыли сами — значит, и держать открытой не надо.
      if (this.details.open || !this.pinned) return;
      this.pinned = false;
      remember(PINNED);
      this.showPin();
      onPin();
    });
    // Страница поднята из памяти: закрепить или открепить могли на другой.
    window.addEventListener('pageshow', (e) => {
      const pinned = recall(PINNED) !== undefined;
      if (!e.persisted || pinned === this.pinned) return;
      this.pinned = pinned;
      this.details.open = pinned;
      this.showPin();
      onPin();
    });
    this.showPin();
    const root = find('.legend');
    root.replaceChildren(this.demo.root, this.details, this.row);
    document.addEventListener('pointerdown', ({ target }) => {
      // Пометка остаётся: её первый шаг — нажать на рисунок.
      if (!root.contains(target as Node)) this.fold();
    });
  }

  /** Рисует легенду; отдаёт, сколько места снизу она занимает, px. */
  draw(signs: readonly LegendLine[], lines: readonly LegendLine[]): number {
    this.row.replaceChildren(...[...signs, ...lines].map(rowOf));
    this.signs.replaceChildren(...signs.map(rowOf));
    this.lines.replaceChildren(...lines.map(rowOf));
    this.linesTitle.hidden = lines.length === 0;
    const tall = this.sheet.offsetHeight + 8;
    // На низком экране закреплённая легенда лежит поверх: рисунку нужно место.
    const roomy = tall < find('main').clientHeight / 3;
    return this.pinned && roomy ? ROW + tall : ROW;
  }

  /** Закрывает раскрытое, кроме закреплённого; `false` — закрывать нечего. */
  close(): boolean {
    const demo = this.demo.close();
    return this.fold() || demo;
  }

  private fold(): boolean {
    const { details } = this;
    if (this.pinned || !details.open) return false;
    const held = this.sheet.contains(document.activeElement);
    details.open = false;
    if (held) details.querySelector('summary')?.focus();
    return true;
  }

  private showPin(): void {
    this.pin.textContent = this.pinned ? 'Открепить' : 'Закрепить';
  }
}

function rowOf({ role, glyph, arrow, line, tip, text }: LegendLine): Node {
  const kind = [
    glyph && 'glyph',
    arrow && 'arrow',
    line && 'stroke',
    !role && 'any',
  ];
  const mark = h('i', { class: kind.filter(Boolean).join(' ') }, arrow);
  if (glyph) mark.append(iconOf(glyph));
  if (line) mark.append(strokeOf(line, tip));
  if (role) {
    mark.style.setProperty('--fill', `var(--fill-${role}, var(--c))`);
    mark.style.setProperty('--on', `var(--on-${role}, var(--card))`);
    mark.style.setProperty('--stroke', `var(--line-${role})`);
  }
  return h('li', { role }, mark, text);
}

/** Значок рисунка — картинкой страницы. */
function iconOf(glyph: Glyph): SVGElement {
  const paths = GLYPHS[glyph].map(([how, d]) =>
    svg('path', { d, class: how === 'f' ? 'fill' : 'line' }),
  );
  return picture('0 0 16 16', paths);
}

/** Отрезок линии, как на рисунке: сплошной или пунктир, со стрелкой или без. */
function strokeOf(line: 'solid' | 'dashed', tip?: boolean): SVGElement {
  const dash: Record<string, string> =
    line === 'dashed' ? { 'stroke-dasharray': '5 4' } : {};
  return picture('0 0 30 10', [
    svg('path', { d: tip ? 'M1 5H23' : 'M1 5H29', class: 'line', ...dash }),
    ...(tip ? [svg('path', { d: 'M30 5 22 1.5V8.5Z', class: 'fill' })] : []),
  ]);
}

function picture(viewBox: string, paths: readonly SVGElement[]): SVGElement {
  const root = svg('svg', { viewBox, 'aria-hidden': 'true' });
  root.append(...paths);
  return root;
}

function svg(tag: string, attrs: Readonly<Record<string, string>>): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el as SVGElement;
}
