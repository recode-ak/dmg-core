import { audiences } from '../graph/audiences';
import type { WebGraph } from '../graph/web-graph';
import { addressOf, placeOf } from '../lenses/address';
import { findPlaces, type Place } from '../lenses/find';
import { legendOf, linesOf } from '../lenses/legend';
import type { Lens, View } from '../lenses/lens.types';
import { EMPTY } from '../lenses/lens-kit';
import {
  defaultSubject,
  foundLink,
  type LensLink,
  lensesFor,
  linksOf,
} from '../lenses/lenses';
import type { Tour, TourStep } from '../tour/tour.types';
import { hasTour, tourOf } from '../tour/tours';
import { button, find, h } from './dom';
import { type GraphQuestion, GraphSearch } from './graph-search';
import { Legend } from './legend';
import { Panel } from './panel';
import { Picker } from './picker';
import { Show } from './show';
import { Stage } from './stage/stage';
import { Tabs } from './tabs';

/** Ключи сцены, за которыми стоит не узел графа. */
const MORE = 'more:';
const BOX = /^(box|data):/;
const NOTHING: ReadonlySet<string> = new Set();

/** Страница: адрес, вопрос, холст и панель — в одном состоянии. */
export class Viewer {
  readonly stage: Stage;
  readonly lenses: readonly Lens[];
  private readonly panel: Panel;
  private readonly picker: Picker;
  private readonly finder: GraphSearch;
  private readonly show: Show;
  private readonly tabs: Tabs<Lens>;
  private readonly subjects = new Map<string, string>();
  readonly legend = new Legend(
    () => this.stage.chosen,
    () => {
      // Идёт показ: место пересчитает выход из него.
      if (!this.view || this.show.isOn) return;
      this.leaveRoom(this.view);
      this.stage.fit();
    },
  );
  private lens: Lens;
  private id = '';
  /** Предмет из адреса, которого в графе нет. */
  private missing: string | undefined;
  private dev = false;
  private picked: string | undefined;
  /** Что выделить, когда откроется взгляд из поиска. */
  private wanted: string | undefined;
  private expanded = new Set<string>();
  private view: View | undefined;
  /** Отступы под рисунок, с которыми он стоит. */
  private room = '';
  /** Взгляд и предмет, которые сейчас на экране показа. */
  private presented = '';

  constructor(
    private readonly g: WebGraph,
    private readonly appName: string,
    first: Lens,
  ) {
    this.lenses = lensesFor(g);
    this.lens = first;
    this.stage = new Stage(find<HTMLCanvasElement>('canvas'), {
      select: (target) => {
        if (this.show.isOn) return;
        if (target?.key.startsWith(MORE)) {
          this.expanded.add(target.key.slice(MORE.length));
          this.render();
        } else this.pick(target?.key, target?.id);
      },
      open: (node) => {
        if (this.show.isOn) return;
        const links = node.id ? this.linksFrom(node.id) : [];
        const link =
          this.lens.id === 'node'
            ? links.find((l) => l.lens.id === 'node')
            : links[0];
        if (link) this.go(link.lens, link.id);
      },
    });
    this.panel = new Panel(find('aside'), g, audiences(g), {
      follow: (key) => this.follow(key),
      point: (key) => this.stage.point(key),
      back: () => this.pick(undefined),
      go: (link) => this.go(link.lens, link.id),
    });
    this.picker = new Picker(find('.picker'));
    this.finder = new GraphSearch(g);
    this.tabs = new Tabs(find('nav'), this.lenses, (l) => this.go(l));
    this.show = new Show(find('.show'), {
      tour: (lens, id) => tourOf(g, lens, id),
      present: (step) => this.present(step),
      stop: (step) => this.leaveShow(step),
    });
    // Место под закреплённую легенду зависит от высоты окна.
    new ResizeObserver(() => {
      if (!this.view || this.show.isOn) return;
      if (this.leaveRoom(this.view)) this.stage.fit(false);
    }).observe(find('main'));
  }

  /** Открывает взгляд: предмет — названный, последний у взгляда или лучший. */
  go(lens: Lens, id?: string): void {
    let subject = '';
    if (lens.subjects) {
      const named = id !== undefined && this.g.node(id) ? id : undefined;
      subject =
        named ??
        this.subjects.get(lens.id) ??
        this.carriedTo(lens) ??
        defaultSubject(this.g, lens);
    }
    const hash = addressOf(lens.id, subject);
    if (location.hash === hash) this.open();
    else location.hash = hash;
  }

  /** Показывает то, что в адресе страницы; идёт показ — он кончается. */
  open(): void {
    if (this.show.isOn) this.closeShow();
    const place = placeOf(this.g, this.lenses, location.hash);
    if (!place) return;
    const { lens, subject: id, missing } = place;
    const origin = id && this.stage.has(id) ? id : this.picked;
    this.lens = lens;
    this.id = id;
    this.missing = missing;
    if (id) this.subjects.set(lens.id, id);
    this.picked = undefined;
    this.expanded = new Set();
    this.render(origin);
    const { wanted } = this;
    this.wanted = undefined;
    if (wanted && this.stage.has(wanted)) this.pick(wanted);
  }

  /** Начинает рассказ о том, что открыто. */
  startShow(): void {
    this.picker.close();
    this.tell(tourOf(this.g, this.lens.id, this.id));
  }

  /** Клавиша показа; показ не идёт или клавиша не его — `false`. */
  ownKey(e: KeyboardEvent): boolean {
    return this.show.key(e);
  }

  search(): void {
    const lens = this.lenses.find((l) => l.id === 'node');
    if (lens) {
      const words = this.dev
        ? 'Название, слово из описания или часть id'
        : 'Название или слово из описания';
      this.choose(lens, find('.find'), words, {
        places: (query) => findPlaces(this.g, this.lenses, query),
        visit: (place) => this.visit(place),
        choose: (id) => this.openFound(id),
      });
    }
  }

  /** Найденное: разработчику — все связи, остальным — взгляд, который о нём расскажет. */
  private openFound(id: string): void {
    const node = this.g.node(id);
    if (!node) return;
    const { lens, id: subject } = foundLink(
      this.g,
      this.lenses,
      node,
      this.dev,
    ) ?? { lens: this.lens, id };
    this.go(lens, subject);
  }

  /** Открывает место из поиска: взгляд и то, что в нём выделить. */
  private visit({ lens, key }: Place): void {
    this.wanted = key;
    this.go(lens);
  }

  escape(): void {
    this.tabs.close();
    if (this.picker.isOpen) this.picker.close();
    else this.pick(undefined);
  }

  /** Окно выбора уже открыто или идёт показ — искать не сейчас. */
  get canSearch(): boolean {
    return !this.picker.isOpen && !this.show.isOn;
  }

  setDev(dev: boolean): void {
    this.dev = dev;
    const { picked } = this;
    this.render();
    if (picked && this.stage.has(picked)) this.pick(picked);
  }

  private tell(tour: Tour): void {
    document.body.toggleAttribute('data-show', true);
    this.presented = '';
    this.show.start(tour);
  }

  /** Шаг показа: та же сцена — только камера и свет, другая — перелёт узлов. */
  private present(step: TourStep): void {
    const lens = this.lenses.find((l) => l.id === step.lens);
    if (!lens) return;
    const { g, stage } = this;
    const address = addressOf(step.lens, step.subject);
    const same = this.presented === address && this.view !== undefined;
    if (!same) {
      const ctx = { g, measure: stage.measure, dev: false, expanded: NOTHING };
      this.view = lens.build(ctx, step.subject);
    }
    this.presented = address;
    const { scene } = this.view ?? {};
    if (!scene) return;
    const shot = step.shoot?.(scene) ?? {};
    stage.leave({ left: 24, right: 24, top: 12, bottom: 12 });
    stage.resize();
    if (same) stage.direct(shot);
    else stage.show(scene, step.subject || undefined, shot);
  }

  /** Конец показа: страница остаётся на том, что было на экране. */
  private leaveShow(step: TourStep): void {
    this.closeShow();
    const lens = this.lenses.find((l) => l.id === step.lens);
    if (lens) this.go(lens, step.subject || undefined);
  }

  private closeShow(): void {
    this.show.close();
    this.presented = '';
    document.body.toggleAttribute('data-show', false);
    this.stage.resize();
  }

  private render(origin?: string): void {
    const { g, dev, expanded, stage, lens } = this;
    const ctx = { g, measure: stage.measure, dev, expanded };
    this.view = this.missing ? nothing(this.missing) : lens.build(ctx, this.id);
    this.drawQuestion(this.view);
    this.leaveRoom(this.view);
    stage.show(this.view.scene, origin);
    this.tabs.mark(lens);
    document.title = `${lens.tab} — ${this.appName}`;
    this.panel.brief(this.view.brief);
  }

  /** Легенда — по рисунку, место под рисунок — по легенде; `true` — оно сменилось. */
  private leaveRoom(view: View): boolean {
    const bottom = this.legend.draw(legendOf(view), linesOf(view));
    const top = innerWidth > 1800 ? 70 : 60;
    const room = `${top} ${bottom}`;
    const moved = room !== this.room;
    this.room = room;
    this.stage.leave({ left: 0, right: 0, top, bottom });
    return moved;
  }

  private pick(key: string | undefined, id = key): void {
    if (!this.view) return;
    this.picked = key;
    this.stage.pick(key);
    const { brief } = this.view;
    const node = id ? this.g.node(id) : undefined;
    const detail = key ? this.lens.detail?.(this.g, key) : undefined;
    const only = brief.sections.filter((s) => s.key && s.key === key);
    if (detail) this.panel.brief(detail, true);
    else if (only.length > 0) {
      this.panel.brief({ ...brief, sections: only }, true);
    } else if (node) {
      this.panel.node(node, this.linksFrom(node.id), this.dev);
    } else this.panel.brief(brief);
  }

  /** Строка панели: узел на рисунке — выделить, нет — открыть его лучший взгляд. */
  private follow(key: string): void {
    if (this.stage.has(key)) {
      this.pick(key, key.replace(BOX, ''));
      return;
    }
    const link = this.linksFrom(key)[0];
    if (link) this.go(link.lens, link.id);
  }

  /** Куда ведёт узел, кроме того, что уже открыто. */
  private linksFrom(id: string): LensLink[] {
    const node = this.g.node(id);
    const links = node ? linksOf(this.g, this.lenses, node) : [];
    return links.filter((l) => l.lens !== this.lens || l.id !== this.id);
  }

  /** Предмет прежнего взгляда, если новый умеет о нём рассказать. */
  private carriedTo(lens: Lens): string | undefined {
    const seen =
      this.picked && this.g.node(this.picked) ? this.picked : this.id;
    const has = lens
      .subjects?.(this.g)
      .some((group) => group.nodes.some((node) => node.id === seen));
    return has ? seen : undefined;
  }

  private choose(
    lens: Lens,
    anchor: HTMLElement,
    placeholder: string,
    more: Partial<Pick<GraphQuestion, 'places' | 'visit' | 'choose'>> = {},
  ): void {
    const groups = lens.subjects?.(this.g) ?? [];
    const choose = (id: string) => this.go(lens, id);
    const { dev } = this;
    const question = this.finder.ask({ groups, dev, choose, ...more });
    this.picker.open({ placeholder, ...question }, anchor);
  }

  private drawQuestion({ scene }: View): void {
    const { lens, stage } = this;
    const words = 'Начни писать, например слово с кнопки';
    const subject = button(
      this.g.node(this.id)?.label ?? 'выбрать',
      () => this.choose(lens, subject, words),
      'subject',
    );
    subject.title = 'Выбрать другое';
    const held = find('.ask').contains(document.activeElement);
    const show = button('Показать', () => this.startShow(), 'start');
    show.title = 'Рассказ по шагам: дальше — →, назад — ←, выйти — Esc';
    find('.ask').replaceChildren(
      h('span', {}, lens.question),
      ...(lens.subjects ? [subject] : []),
      ...(this.missing || !hasTour(lens.id) ? [] : [show]),
      ...(scene.waves
        ? [button('Проиграть ещё раз', () => stage.replay(), 'replay')]
        : []),
    );
    if (held && lens.subjects) subject.focus();
  }
}

/** Ответ на адрес с чужим предметом: ничего другого вместо него не показываем. */
function nothing(id: string): View {
  return {
    scene: {
      ...EMPTY.scene,
      nodes: [
        {
          key: 'missing',
          x: 0,
          y: 0,
          w: 270,
          h: 46,
          shape: 'chip',
          role: 'plain',
          title: 'Такого в этом графе нет',
          loose: true,
        },
      ],
    },
    brief: {
      lead: `«${id}» — такого в этом графе нет. Нажми «выбрать» сверху и найди нужное.`,
      sections: [],
      caveats: [
        'Возможно, ссылка сделана по другой версии приложения или предмет переименован.',
      ],
    },
  };
}
