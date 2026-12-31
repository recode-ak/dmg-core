import type { SystemMap } from '../../../system/system-map.types';
import type { MapEntry, SystemIndex } from '../../system-index';
import { systemScene } from '../../system-scene';
import { keyOf, selectionOf } from '../../system-trace';
import {
  readState,
  type Selection,
  type State,
  settle,
  stateHash,
  undescribed,
  VIEWS,
  type ViewName,
  viewFor,
} from '../../system-view';
import { find, h } from '../dom';
import { Legend, type LegendLine } from '../legend';
import { type Option, Picker } from '../picker';
import type { StagePage } from '../shell';
import { Stage } from '../stage/stage';
import { Tabs } from '../tabs';
import { SystemPanel } from './panel';
import { VIEW_TABS, type ViewTab } from './words';

/** Место на холсте под вопрос сверху, px; на узком вопроса нет. */
const ASK = 60;
/** Поля камеры вокруг рисунка, px. */
const EDGES = { w: 48, h: 40 };
const SIDES = {
  app: { title: 'Приложения', role: 'plain', word: 'приложение' },
  back: { title: 'Бэкенд', role: 'data', word: 'API-модуль' },
  front: { title: 'Фронтенд', role: 'person', word: 'UI-модуль' },
} as const;

/** Страница карты: вид, каналы и выбранное — в адресе, холст и панель — по ним. */
export class SystemViewer implements StagePage {
  readonly stage: Stage;
  readonly legend = new Legend(
    () => this.stage.chosen,
    () => {
      this.render();
    },
  );
  private readonly panel: SystemPanel;
  private readonly picker = new Picker(find('.picker'));
  private readonly tabs: Tabs<ViewTab>;
  private readonly map: SystemMap;
  private state: State = readState('');
  /** Что нарисовано: вид, каналы и место под рисунок. */
  private drawn = '';

  constructor(private readonly index: SystemIndex) {
    this.map = index.map;
    this.stage = new Stage(find<HTMLCanvasElement>('canvas'), {
      select: (target) => this.select(target && selectionOf(target.key)),
      open: () => undefined,
    });
    this.panel = new SystemPanel(find('aside'), index, {
      follow: (key) => this.jump(key),
      point: (key) => this.stage.point(key),
      back: () => this.select(undefined),
    });
    const tabs = VIEWS.map((view) => VIEW_TABS[view]);
    this.tabs = new Tabs(find('nav'), tabs, ({ id }) => this.look(id));
    window.addEventListener('popstate', () => this.open());
    new ResizeObserver(() => {
      // Рисунок разложен заново — выбранное снова могло уйти за край.
      if (this.drawn && this.render()) this.reveal();
    }).observe(find('main'));
  }

  /** Показывает то, что в адресе страницы. */
  open(): void {
    const wanted = readState(location.hash);
    const next = settle(this.map, wanted);
    // Адрес со снятым выбором не должен его возвращать.
    if (stateHash(next) !== stateHash(wanted)) {
      history.replaceState(null, '', stateHash(next) || bare());
    }
    this.apply(next);
    this.reveal();
  }

  search(): void {
    const groups = Map.groupBy(this.index.entries, (entry) => entry.side);
    this.picker.open(
      {
        placeholder: 'Приложение, модуль или слово из описания',
        groups: [...groups].map(([side, entries]) => ({
          title: SIDES[side].title,
          options: entries.map((entry) => this.option(entry)),
        })),
        find: (query) =>
          this.index.find(query).map((entry) => this.option(entry)),
        nothing: 'Ничего не нашлось. Попробуй другое слово.',
      },
      find('.find'),
    );
  }

  get canSearch(): boolean {
    return !this.picker.isOpen;
  }

  escape(): void {
    if (this.picker.isOpen) this.picker.close();
    else this.select(undefined);
  }

  private option({ key, side, label, owner }: MapEntry): Option {
    const { role, word } = SIDES[side];
    const note = owner ? `${word} · ${owner}` : word;
    return { role, label, note, choose: () => this.jump(key) };
  }

  /** Выбрать из панели или поиска: место может быть за краем холста. */
  private jump(key: string): void {
    this.select(selectionOf(key));
    this.reveal();
  }

  private reveal(): void {
    const { select } = this.state;
    if (select) this.stage.reveal(keyOf(select));
  }

  private select(selection: Selection | undefined): void {
    const { view, off } = this.state;
    const shown =
      selection && 'part' in selection
        ? viewFor(view, selection.part, this.map)
        : view;
    this.go({ view: shown, off, ...(selection ? { select: selection } : {}) });
  }

  private look(view: ViewName): void {
    const { off, select } = this.state;
    const part = select && 'part' in select ? select.part : undefined;
    // Выбранное, которого в новом виде нет, снимается.
    const keep = select && (!part || viewFor(view, part, this.map) === view);
    this.go({ view, off, ...(keep ? { select } : {}) });
  }

  private turn(channel: string, on: boolean): void {
    const off = new Set(this.state.off);
    if (on) off.delete(channel);
    else off.add(channel);
    this.go({ ...this.state, off });
  }

  private go(wanted: State): void {
    const next = settle(this.map, wanted);
    const hash = stateHash(next);
    if (hash === stateHash(this.state)) return;
    // Пустой хеш браузер оставил бы решёткой, а `pushState` убирает.
    history.pushState(null, '', hash || bare());
    this.apply(next);
  }

  private apply(next: State): void {
    const inPanel = !!document.activeElement?.closest('aside');
    this.state = next;
    this.tabs.mark(VIEW_TABS[next.view]);
    this.drawChannels();
    this.render();
    this.panel.show(next);
    // Кнопки, на которой был фокус, в новой панели нет.
    if (inPanel) find('aside h2').focus({ preventScroll: true });
  }

  /** Рисунок по состоянию; тот же вид в том же месте — только выделение, `false`. */
  private render(): boolean {
    const { stage, state } = this;
    const { clientWidth, clientHeight } = find('main');
    const w = clientWidth - EDGES.w;
    const top = find('.ask').offsetHeight > 0 ? ASK : 0;
    // Место — по легенде без выбора: иначе рисунок прыгал бы от щелчка.
    const bottom = this.drawLegend(false);
    this.drawLegend(!!state.select && !('pair' in state.select));
    const h = clientHeight - top - bottom - EDGES.h;
    if (w <= 0 || h <= 0) return false;
    const drawn = JSON.stringify([state.view, [...state.off], w, h]);
    const moved = drawn !== this.drawn;
    if (moved) {
      this.drawn = drawn;
      stage.leave({ left: 0, right: 0, top, bottom });
      // Шапка могла сменить высоту холста: наблюдатель узнал бы позже и сбил кадр.
      stage.resize();
      stage.show(systemScene(this.map, state, stage.measure, { w, h }));
    }
    stage.pick(state.select && keyOf(state.select));
    return moved;
  }

  private drawLegend(picked: boolean): number {
    const { view } = this.state;
    const lines: (LegendLine | false)[] = [
      view === 'both' && {
        role: 'person',
        glyph: 'screen',
        text: 'UI-модуль',
      },
      { role: 'data', glyph: 'module', text: 'API-модуль' },
      undescribed(this.map) && {
        role: 'plain',
        glyph: 'app',
        text: 'приложение, устройство не описано',
      },
      picked && {
        role: 'caller',
        arrow: '→',
        text: 'обращается к выбранному',
      },
      picked && {
        role: 'callee',
        arrow: '←',
        text: 'к нему обращается выбранное',
      },
    ];
    const calls: LegendLine = {
      ...{ line: 'solid', role: 'plain', tip: true },
      text: 'обращается к другому; число — сколько разных действий и событий',
    };
    return this.legend.draw(
      lines.filter((line) => line !== false),
      this.map.links.length > 0 ? [calls] : [],
    );
  }

  private drawChannels(): void {
    const { view, off } = this.state;
    const channels = this.map.apps.flatMap((app) =>
      app.channels.map((channel) => ({ app, ...channel })),
    );
    const box = find('.channels');
    const held = box.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.channel
      : undefined;
    box.hidden = view === 'back' || channels.length === 0;
    const twice = (label: string) =>
      channels.filter((one) => one.label === label).length > 1;
    box.replaceChildren(
      find('.channels legend'),
      ...channels.map(({ app, key, label }) => {
        const data = { channel: key };
        const attrs = { type: 'checkbox', data };
        const input = h('input', attrs) as HTMLInputElement;
        input.checked = !off.has(key);
        input.addEventListener('change', () => this.turn(key, input.checked));
        return h(
          'label',
          {},
          input,
          twice(label) ? `${app.label}: ${label}` : label,
        );
      }),
    );
    if (held) find(`[data-channel="${CSS.escape(held)}"]`).focus();
  }
}

/** Адрес страницы без хеша. */
function bare(): string {
  return location.pathname + location.search;
}
