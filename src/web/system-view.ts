import type {
  MapApp,
  MapLink,
  MapPart,
  SystemMap,
} from '../system/system-map.types';

/** Что на карте видно и что выбрано — без страницы: проверяется тестами. */

export const VIEWS = ['back', 'front', 'both'] as const;
export type ViewName = (typeof VIEWS)[number];

export type Selection =
  | { readonly part: string }
  | { readonly app: string }
  | { readonly pair: readonly [string, string] };

export interface State {
  readonly view: ViewName;
  /** Выключенные каналы */
  readonly off: ReadonlySet<string>;
  readonly select?: Selection;
}

export interface ShownApp {
  readonly app: MapApp;
  readonly modules: readonly MapPart[];
  readonly screens: readonly MapPart[];
}

export interface Arrow {
  readonly from: string;
  readonly to: string;
  /** Сколько разных действий и событий */
  readonly count: number;
}

/** Ключ приложения в ключе части */
export function homeOf(part: string): string {
  return part.slice(0, part.indexOf('/'));
}

/** Разделы, которые есть хотя бы в одном включённом канале */
function screensOn(app: MapApp, off: ReadonlySet<string>): MapPart[] {
  const on = new Set(
    app.channels.filter((one) => !off.has(one.key)).flatMap((one) => one.parts),
  );
  return app.screens.filter((screen) => on.has(screen.key));
}

export function shownApps(
  map: SystemMap,
  view: ViewName,
  off: ReadonlySet<string>,
): ShownApp[] {
  return map.apps
    .filter((app) => view !== 'front' || app.screens.length > 0)
    .map((app) => ({
      app,
      modules: view === 'front' ? [] : app.modules,
      screens: view === 'back' ? [] : screensOn(app, off),
    }));
}

/** Обращения между тем, что видно */
export function shownLinks(
  map: SystemMap,
  view: ViewName,
  off: ReadonlySet<string>,
): MapLink[] {
  const seen = new Set(
    shownApps(map, view, off).flatMap(({ modules, screens }) =>
      [...modules, ...screens].map((part) => part.key),
    ),
  );
  return map.links.filter(({ from, to }) => seen.has(from) && seen.has(to));
}

export function arrows(
  map: SystemMap,
  view: ViewName,
  off: ReadonlySet<string>,
): Arrow[] {
  const pairs = new Map<
    string,
    { from: string; to: string; uses: Set<string> }
  >();
  for (const link of shownLinks(map, view, off)) {
    const from = homeOf(link.from);
    const to = homeOf(link.to);
    if (from === to) continue;
    const id = `${from}>${to}`;
    const pair = pairs.get(id) ?? { from, to, uses: new Set<string>() };
    pairs.set(id, pair);
    for (const use of link.uses) pair.uses.add(`${link.to}|${use.op}`);
  }
  return [...pairs.values()].map(({ from, to, uses }) => ({
    from,
    to,
    count: uses.size,
  }));
}

/** Кто обращается к части и к кому она */
export function neighbours(
  map: SystemMap,
  part: string,
): { readonly callers: MapLink[]; readonly calls: MapLink[] } {
  return {
    callers: map.links.filter((link) => link.to === part),
    calls: map.links.filter((link) => link.from === part),
  };
}

/** Вид, в котором часть видна: прежний, а не видна — «Вместе» */
export function viewFor(
  view: ViewName,
  part: string,
  map: SystemMap,
): ViewName {
  const screen = map.apps.some((app) =>
    app.screens.some((one) => one.key === part),
  );
  return view === (screen ? 'back' : 'front') ? 'both' : view;
}

export function stateHash({ view, off, select }: State): string {
  const params = new URLSearchParams();
  if (view !== 'back') params.set('view', view);
  if (select && 'part' in select) params.set('part', select.part);
  if (select && 'app' in select) params.set('app', select.app);
  if (select && 'pair' in select) {
    for (const end of select.pair) params.append('pair', end);
  }
  for (const channel of off) params.append('off', channel);
  const text = params.toString();
  return text ? `#${text}` : '';
}

export function readState(hash: string): State {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const view = VIEWS.find((one) => one === params.get('view')) ?? 'back';
  const off = new Set(params.getAll('off'));
  const select = selectionOf(params);
  return { view, off, ...(select ? { select } : {}) };
}

function selectionOf(params: URLSearchParams): Selection | undefined {
  const part = params.get('part');
  if (part) return { part };
  const app = params.get('app');
  if (app) return { app };
  const [from, to] = params.getAll('pair');
  return from && to ? { pair: [from, to] } : undefined;
}
