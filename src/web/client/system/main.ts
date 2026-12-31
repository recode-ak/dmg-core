import type { SystemMap } from '../../../system/system-map.types';
import {
  readState,
  type Selection,
  type State,
  settle,
  stateHash,
  VIEWS,
  viewFor,
} from '../../system-view';
import { button, find, h } from '../dom';
import { Board } from './board';
import { Index } from './model';
import { Panel } from './panel';
import { VIEW_WORDS } from './words';

const map: SystemMap = JSON.parse(find('#system').textContent ?? '');
const index = new Index(map);
const main = find('main');
let state: State = readState(location.hash);

const events = { select };
const board = new Board(
  main,
  find('.stage'),
  find('.needed'),
  find('.alone'),
  index,
  events,
);
const panel = new Panel(find('aside'), index, events);

find('header h1').textContent = map.server;
document.title = `Карта: ${map.server}`;

function go(wanted: State): void {
  const next = settle(map, wanted);
  const hash = stateHash(next);
  if (hash === stateHash(state)) return;
  // Пустой хеш браузер оставил бы решёткой, а `pushState` убирает.
  history.pushState(null, '', hash || location.pathname + location.search);
  apply(next);
}

function select(selection: Selection | undefined): void {
  const { view, off } = state;
  const shown =
    selection && 'part' in selection
      ? viewFor(view, selection.part, map)
      : view;
  go({ view: shown, off, ...(selection ? { select: selection } : {}) });
}

/** Перерисовать, что изменилось; фокус остаётся на той же кнопке */
function apply(wanted: State, force = false): void {
  const next = settle(map, wanted);
  // Адрес со снятым выбором не должен его возвращать.
  if (stateHash(next) !== stateHash(wanted)) {
    history.replaceState(null, '', stateHash(next) || location.pathname);
  }
  const redraw =
    force ||
    next.view !== state.view ||
    [...next.off].join() !== [...state.off].join();
  const focused = document.activeElement as HTMLElement | null;
  const key = focused?.dataset.key;
  const inPanel = !!focused?.closest('aside');
  state = next;
  if (redraw) {
    header();
    board.draw(state);
  } else board.mark(state);
  panel.show(state);
  if (inPanel) find('aside h2').focus({ preventScroll: true });
  else if (key) {
    main.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus();
  }
}

function header(): void {
  find('nav').replaceChildren(
    ...VIEWS.map((view) => {
      const el = button(VIEW_WORDS[view], () => {
        const { off, select: selected } = state;
        const part = selected && 'part' in selected ? selected.part : undefined;
        // Выбранное, которого в новом виде нет, снимается.
        const keep = selected && (!part || viewFor(view, part, map) === view);
        go({ view, off, ...(keep ? { select: selected } : {}) });
      });
      if (view === state.view) el.setAttribute('aria-current', 'true');
      el.dataset.view = view;
      return el;
    }),
  );
  const channels = map.apps.flatMap((app) =>
    app.channels.map((channel) => ({ app, channel })),
  );
  const box = find('.channels');
  box.hidden = state.view === 'back' || channels.length === 0;
  const twice = (label: string) =>
    channels.filter((one) => one.channel.label === label).length > 1;
  box.replaceChildren(
    find('.channels legend'),
    ...channels.map(({ app, channel }) => {
      const input = h('input', { type: 'checkbox' }) as HTMLInputElement;
      input.checked = !state.off.has(channel.key);
      input.dataset.channel = channel.key;
      input.addEventListener('change', () => {
        const off = new Set(state.off);
        if (input.checked) off.delete(channel.key);
        else off.add(channel.key);
        go({ ...state, off });
        find<HTMLInputElement>(
          `[data-channel="${CSS.escape(channel.key)}"]`,
        ).focus();
      });
      const label = twice(channel.label)
        ? `${app.label}: ${channel.label}`
        : channel.label;
      return h('label', {}, input, label);
    }),
  );
}

find('.dark').addEventListener('click', () => {
  document.documentElement.toggleAttribute('data-dark');
});
document.documentElement.toggleAttribute(
  'data-dark',
  matchMedia('(prefers-color-scheme: dark)').matches,
);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') select(undefined);
});
window.addEventListener('popstate', () => apply(readState(location.hash)));
window.addEventListener('hashchange', () => apply(readState(location.hash)));
let width = 0;
new ResizeObserver(() => {
  if (main.clientWidth === width) return;
  width = main.clientWidth;
  board.draw(state);
}).observe(main);

// Размеры рамок считаются по шрифту — ждём его; он внутри файла, это мгновенно.
const faces = ['400 15px', '700 15px'].map((face) =>
  document.fonts.load(`${face} "Roboto Condensed"`, 'Карта a'),
);
Promise.all(faces)
  .catch(() => undefined)
  .then(() => apply(state, true));
