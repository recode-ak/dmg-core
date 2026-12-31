import { type Ranked, ranked } from '../../scene/ranked';
import {
  type Arrow,
  arrows,
  boardRows,
  homeOf,
  neededBy,
  neighbours,
  type Selection,
  type ShownApp,
  type State,
} from '../../system-view';
import { button, h } from '../dom';
import type { Index } from './model';

/** Ширины рамки приложения: от просторной к узкой, пока рисунок не влезет */
const WIDTHS = [520, 420, 340, 280, 230, 190, 165, 145];
const GAP = 36;
/** На узком экране каждый пиксель просвета — это горизонтальная прокрутка */
const NARROW = { room: 500, gap: 14 };
const RANK_GAP = 74;
const LABEL = { w: 40, h: 26 };
const SVG = 'http://www.w3.org/2000/svg';

export interface BoardEvents {
  select(selection: Selection): void;
}

/** Рисунок: приложения рядами, кто обращается — выше, стрелки с числами. */
export class Board {
  private readonly boxes = new Map<string, HTMLElement>();
  private readonly chips = new Map<string, HTMLElement>();
  private readonly heads = new Map<string, HTMLElement>();
  private readonly labels = new Map<string, HTMLElement>();
  private readonly lines = new Map<string, SVGGElement>();

  constructor(
    private readonly main: HTMLElement,
    private readonly stage: HTMLElement,
    private readonly needed: HTMLElement,
    private readonly alone: HTMLElement,
    private readonly index: Index,
    private readonly events: BoardEvents,
  ) {}

  draw(state: State): void {
    for (const map of [
      this.boxes,
      this.chips,
      this.heads,
      this.labels,
      this.lines,
    ]) {
      map.clear();
    }
    const links = arrows(this.index.map, state.view, state.off);
    const rows = boardRows(this.index.map, state.view, state.off);
    const shown = [...rows.linked, ...rows.needed, ...rows.alone];
    for (const one of shown) this.boxes.set(one.app.key, this.box(one));
    const boxOf = ({ app }: ShownApp) => this.boxes.get(app.key) as HTMLElement;
    const flow = rows.linked.length === 0;

    this.stage.replaceChildren();
    this.stage.removeAttribute('style');
    this.stage.classList.toggle('flow', flow);
    // Без стрелок ряды не из чего строить: приложения идут подряд.
    if (flow) this.stage.append(...shown.map(boxOf));
    this.row(this.needed, flow ? [] : rows.needed.map(boxOf));
    this.row(this.alone, flow ? [] : rows.alone.map(boxOf));
    if (!flow) {
      for (const one of rows.needed) boxOf(one).append(...this.needs(one));
      this.arrange(rows.linked.map(boxOf), rows.linked, links);
    }
    this.mark(state);
  }

  private row(section: HTMLElement, boxes: readonly HTMLElement[]): void {
    section.querySelector('.row')?.replaceChildren(...boxes);
    section.hidden = boxes.length === 0;
  }

  /** Зависимости словами: линия читалась бы как обращение */
  private needs({ app }: ShownApp): HTMLElement[] {
    const names = (words: string, list: readonly string[]) =>
      list.length > 0 ? [h('p', {}, `${words}: ${list.join(', ')}`)] : [];
    return [
      ...names(
        'от него зависят',
        neededBy(this.index.map, app.key).map((one) => one.label),
      ),
      ...names(
        'зависит от',
        app.needs.filter((need) => need.key).map((need) => need.label),
      ),
    ];
  }

  /** Подсветить выбранное и соседей; рисунок не перестраивается */
  mark({ select }: State): void {
    const part = select && 'part' in select ? select.part : undefined;
    const around = part ? neighbours(this.index.map, part) : undefined;
    const callers = new Set(around?.callers.map((link) => link.from));
    const calls = new Set(around?.calls.map((link) => link.to));
    // Соседей на рисунке нет — гасить остальное не из-за чего.
    const near = [...callers, ...calls].some((key) => this.chips.has(key));
    for (const [key, chip] of this.chips) {
      chip.setAttribute('aria-pressed', String(key === part));
      chip.classList.toggle('caller', callers.has(key));
      chip.classList.toggle('callee', calls.has(key));
      chip.classList.toggle(
        'far',
        near && key !== part && !callers.has(key) && !calls.has(key),
      );
    }
    for (const [key, head] of this.heads) {
      head.setAttribute(
        'aria-pressed',
        String(!!select && 'app' in select && select.app === key),
      );
    }
    const tied = this.nearPairs(select);
    for (const [id, label] of this.labels) {
      const [from = '', to = ''] = id.split('>');
      const pressed =
        !!select &&
        'pair' in select &&
        select.pair[0] === from &&
        select.pair[1] === to;
      label.setAttribute('aria-pressed', String(pressed));
      label.classList.toggle('far', !!tied && !tied(from, to));
      this.lines.get(id)?.classList.toggle('far', !!tied && !tied(from, to));
    }
  }

  private nearPairs(select: Selection | undefined) {
    if (!select) return undefined;
    if ('app' in select) {
      return (from: string, to: string) =>
        from === select.app || to === select.app;
    }
    if ('pair' in select) {
      return (from: string, to: string) =>
        from === select.pair[0] && to === select.pair[1];
    }
    const { callers, calls } = neighbours(this.index.map, select.part);
    const home = homeOf(select.part);
    const ends = new Set([
      ...callers.map((link) => `${homeOf(link.from)}>${home}`),
      ...calls.map((link) => `${home}>${homeOf(link.to)}`),
    ]);
    return (from: string, to: string) => ends.has(`${from}>${to}`);
  }

  private box({ app, modules, screens }: ShownApp): HTMLElement {
    const head = button(app.label, () => this.events.select({ app: app.key }));
    head.dataset.key = `app:${app.key}`;
    this.heads.set(app.key, head);
    const chip = (key: string, label: string, screen: boolean) => {
      const el = button(
        label,
        () => this.events.select({ part: key }),
        screen ? 'chip screen' : 'chip',
      );
      el.dataset.key = `part:${key}`;
      this.chips.set(key, el);
      return el;
    };
    const group = (
      title: string,
      parts: ShownApp['modules'],
      screen: boolean,
    ) =>
      parts.length > 0 && [
        screens.length > 0 && modules.length > 0 && h('h3', {}, title),
        h(
          'div',
          { class: 'chips' },
          parts.map((one) => chip(one.key, one.label, screen)),
        ),
      ];
    return h(
      'div',
      { class: app.page ? 'app-box' : 'app-box bare' },
      head,
      app.version && h('small', {}, `версия ${app.version}`),
      !app.page && h('small', {}, 'устройство не описано'),
      app.retiring && h('small', {}, 'выводится из работы'),
      group('Сервер', modules, false),
      group('Разделы экранов', screens, true),
    );
  }

  /** Расставить рамки слоями и провести между ними линии */
  private arrange(
    boxes: readonly HTMLElement[],
    apps: readonly ShownApp[],
    links: readonly Arrow[],
  ): void {
    this.stage.append(...boxes);
    const { paddingLeft, paddingRight } = getComputedStyle(this.main);
    const room =
      this.main.clientWidth -
      parseFloat(paddingLeft) -
      parseFloat(paddingRight);
    let drawn: ReturnType<typeof this.place> | undefined;
    for (const width of WIDTHS) {
      for (const box of boxes) box.style.maxWidth = `${width}px`;
      drawn = this.place(boxes, apps, links, room < NARROW.room);
      if (drawn.width <= room) break;
    }
    if (!drawn) return;
    const { layout, left, top, width, height } = drawn;
    this.stage.style.width = `${width}px`;
    this.stage.style.height = `${height}px`;
    boxes.forEach((box, i) => {
      const at = layout.at.get(apps[i]?.app.key ?? '');
      if (!at) return;
      box.style.left = `${at.x - box.offsetWidth / 2 - left}px`;
      box.style.top = `${at.y - box.offsetHeight / 2 - top}px`;
    });
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.setAttribute('aria-hidden', 'true');
    svg.append(arrowHead());
    this.stage.prepend(svg);
    for (const link of links) {
      const id = `${link.from}>${link.to}`;
      const route = layout.routes.get(id);
      if (!route) continue;
      const group = document.createElementNS(SVG, 'g');
      route.parts.forEach((points, i) => {
        const path = document.createElementNS(SVG, 'path');
        const d = points
          .map(([x, y], n) => `${n ? 'L' : 'M'}${x - left} ${y - top}`)
          .join('');
        path.setAttribute('d', d);
        if (i === route.parts.length - 1) {
          path.setAttribute('marker-end', 'url(#tip)');
        }
        group.append(path);
      });
      svg.append(group);
      this.lines.set(id, group);
      if (!route.label) continue;
      const from = this.index.app(link.from)?.label ?? link.from;
      const to = this.index.app(link.to)?.label ?? link.to;
      const label = button(
        String(link.count),
        () => this.events.select({ pair: [link.from, link.to] }),
        'count',
      );
      label.title = `${from} обращается к «${to}»: ${link.count}`;
      label.setAttribute('aria-label', label.title);
      label.dataset.key = `pair:${id}`;
      label.style.left = `${route.label.x - left - LABEL.w / 2}px`;
      label.style.top = `${route.label.y - top - LABEL.h / 2}px`;
      label.style.width = `${LABEL.w}px`;
      this.stage.append(label);
      this.labels.set(id, label);
    }
  }

  private place(
    boxes: readonly HTMLElement[],
    apps: readonly ShownApp[],
    links: readonly Arrow[],
    narrow: boolean,
  ): {
    layout: Ranked;
    left: number;
    top: number;
    width: number;
    height: number;
  } {
    const sized = boxes.map((box, i) => ({
      key: apps[i]?.app.key ?? '',
      w: box.offsetWidth,
      h: box.offsetHeight,
    }));
    const layout = ranked(
      sized,
      links.map((link) => ({
        key: `${link.from}>${link.to}`,
        from: link.from,
        to: link.to,
        label: LABEL,
      })),
      { flow: 'down', gap: narrow ? NARROW.gap : GAP, rankGap: RANK_GAP },
    );
    const xs: number[] = [];
    const ys: number[] = [];
    for (const { key, w, h: tall } of sized) {
      const { x, y } = layout.at.get(key) ?? { x: 0, y: 0 };
      xs.push(x - w / 2, x + w / 2);
      ys.push(y - tall / 2, y + tall / 2);
    }
    for (const route of layout.routes.values()) {
      for (const [x, y] of route.parts.flat()) {
        xs.push(x);
        ys.push(y);
      }
      if (route.label) {
        xs.push(route.label.x - LABEL.w / 2, route.label.x + LABEL.w / 2);
      }
    }
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    return {
      layout,
      left,
      top,
      width: Math.ceil(Math.max(...xs) - left),
      height: Math.ceil(Math.max(...ys) - top),
    };
  }
}

function arrowHead(): SVGElement {
  const defs = document.createElementNS(SVG, 'defs');
  const marker = document.createElementNS(SVG, 'marker');
  const set = {
    id: 'tip',
    viewBox: '0 0 10 10',
    refX: '9',
    refY: '5',
    markerWidth: '8',
    markerHeight: '8',
    orient: 'auto',
  };
  for (const [name, value] of Object.entries(set)) {
    marker.setAttribute(name, value);
  }
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', 'M0 0L10 5L0 10z');
  marker.append(path);
  defs.append(marker);
  return defs;
}
