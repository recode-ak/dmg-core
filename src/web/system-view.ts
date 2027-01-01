import type {
  MapApp,
  MapLink,
  MapPackage,
  MapPart,
  MapTie,
  SystemMap,
} from '../system/system-map.types';

/** Что на карте видно и что выбрано — без страницы: проверяется тестами. */

export const VIEWS = ['back', 'both'] as const;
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

/** «Хозяин не назван» — не приложение сервера: версии у него не бывает */
const UNOWNED = '?';

/** Пометка о версии на рамке; нет — сказать о ней нечего */
export function versionNote(app: MapApp, checked: boolean): string | undefined {
  if (app.version) return `версия ${app.version}`;
  // Версию соседа на другом сервере здесь не снимают.
  const taken = checked && app.key !== UNOWNED && !app.away;
  return taken ? 'версия не снята' : undefined;
}

/** Строка о версии на панели приложения */
export function versionLine(
  app: MapApp,
  checked: boolean,
  open = false,
): string {
  const hidden = app.page
    ? []
    : ['Устройство не описано: что внутри, не видно.'];
  if (app.key === UNOWNED) return hidden.join(' ');
  if (app.away) {
    return 'Стоит на другом сервере: видно только то, к чему обращаются отсюда.';
  }
  if (open) {
    const version = app.version ? [`Версия ${app.version}.`] : [];
    return [...version, ...hidden].join(' ');
  }
  if (checked) {
    const version = app.version ? ` ${app.version}` : ' не снята';
    return [`Версия на сервере${version}.`, ...hidden].join(' ');
  }
  return app.version
    ? `Версия в коде ${app.version}, с сервером не сверена.`
    : hidden.join(' ');
}

/** Версии пары после сверки: сервиса и его клиента у обращающегося */
export function pairVersions(
  map: SystemMap,
  from: string,
  to: string,
): string[] {
  const source = map.apps.find((app) => app.key === from);
  const target = map.apps.find((app) => app.key === to);
  if (!map.checked || !source || !target || to === UNOWNED) return [];
  const said = (words: string, version: string | undefined) => {
    if (version) return [`${words}: ${version}`];
    return map.open ? [] : [`${words} не снята`];
  };
  const client = source.clients?.[to];
  const differ =
    client && target.version && numberOf(client) !== numberOf(target.version);
  return [
    ...(target.away
      ? []
      : said(`Версия «${target.label}» на сервере`, target.version)),
    ...said(`Версия клиента у «${source.label}»`, client),
    ...(differ
      ? ['Номера могут не совпадать: клиент и сервис обновляют отдельно.']
      : []),
  ];
}

function numberOf(version: string): string {
  return version.match(/\d+\.\d+\.\d+/)?.[0] ?? version;
}

/** Есть на этом сервере приложение, устройство которого не описано */
export function undescribed(map: SystemMap): boolean {
  return map.apps.some((app) => !app.page && !app.away);
}

/** Время сверки — по часам читающего; `timeZone` — для проверки */
export function checkedLine(at: string, timeZone?: string): string {
  const moment = new Date(at).toLocaleString('ru', {
    ...{ day: '2-digit', month: '2-digit', year: 'numeric' },
    ...{ hour: '2-digit', minute: '2-digit', timeZone },
  });
  return `сверено ${moment}`;
}

/** Общий пакет; подпись из снимка иногда уже называет его сама */
export function packageLine({ name, version }: MapPackage): string {
  return version.startsWith(`${name} `) ? version : `${name} ${version}`;
}

/** Ключ приложения в ключе части */
export function homeOf(part: string): string {
  return part.slice(0, part.indexOf('/'));
}

/** UI-модули, у которых включённые каналы одни и те же */
export interface ChannelGroup {
  readonly channels: readonly string[];
  readonly parts: readonly MapPart[];
}

/**
 * UI-модули по включённым каналам. Раздел из нескольких каналов стоит
 * один раз — в группе с их именами; «Без канала» — последним.
 */
export function channelGroups(
  app: MapApp,
  off: ReadonlySet<string>,
): ChannelGroup[] {
  const on = app.channels.filter((channel) => !off.has(channel.key));
  const own = (part: MapPart) =>
    on.flatMap(({ parts }, i) => (parts.includes(part.key) ? [i] : []));
  const groups = Map.groupBy(app.screens, (part) => own(part).join());
  // Ничьи разделы лежат в канале с ключом «…/-»: такого у графа не бывает.
  const last = on.findIndex((channel) => channel.key === `${app.key}/-`);
  return [...groups]
    .map(([ids, parts]) => ({
      ids: ids ? ids.split(',').map(Number) : [],
      parts,
    }))
    .filter(({ ids }) => ids.length > 0)
    .sort(
      (a, b) =>
        Number(a.ids[0] === last) - Number(b.ids[0] === last) ||
        a.ids.length - b.ids.length ||
        (a.ids.find((id, i) => id !== b.ids[i]) ?? 0) -
          (b.ids.find((id, i) => id !== a.ids[i]) ?? 0),
    )
    .map(({ ids, parts }) => ({
      channels: ids.flatMap((id) => on[id]?.label ?? []),
      parts,
    }));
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
  return map.apps.map((app) => ({
    app,
    modules: app.modules,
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

/** Записанные зависимости части, за которыми обращений не видно */
export function declaredTies(
  map: SystemMap,
  part: string,
): { readonly users: string[]; readonly bases: string[] } {
  return {
    users: map.declared.flatMap(({ from, to }) => (to === part ? from : [])),
    bases: map.declared.flatMap(({ from, to }) => (from === part ? to : [])),
  };
}

/** То же у приложения: зависимости его модулей от чужих и чужих — от его */
export function appTies(
  map: SystemMap,
  key: string,
): { readonly users: MapTie[]; readonly bases: MapTie[] } {
  const outer = map.declared.filter(
    ({ from, to }) => homeOf(from) !== homeOf(to),
  );
  return {
    users: outer.filter(({ to }) => homeOf(to) === key),
    bases: outer.filter(({ from }) => homeOf(from) === key),
  };
}

/** Подробная страница приложения лежит рядом с картой */
export function hasPage(map: SystemMap, app: MapApp): boolean {
  return app.page && map.pages !== false;
}

/** Есть у пары обращения, которых вид или выключенный канал не показывает */
export function partial(
  map: SystemMap,
  view: ViewName,
  off: ReadonlySet<string>,
  [from, to]: readonly [string, string],
): boolean {
  // Не число на стрелке: одно действие могут звать и бэкенд, и фронтенд.
  const count = (links: readonly MapLink[]) =>
    links.filter((one) => homeOf(one.from) === from && homeOf(one.to) === to)
      .length;
  const all = count(shownLinks(map, 'both', new Set()));
  return all > count(shownLinks(map, view, off));
}

/** Кто назвал приложение тем, от чего зависит */
export function neededBy(map: SystemMap, key: string): MapApp[] {
  return map.apps.filter((app) => app.needs.some((need) => need.key === key));
}

/**
 * Ряды рисунка: приложения со стрелками; без стрелок, но связанные
 * зависимостью из манифеста или записью модуля; ни с чем не связанные.
 */
export function boardRows(
  map: SystemMap,
  view: ViewName,
  off: ReadonlySet<string>,
): Readonly<Record<'linked' | 'needed' | 'alone', ShownApp[]>> {
  const tied = new Set(
    arrows(map, view, off).flatMap(({ from, to }) => [from, to]),
  );
  const rows = {
    linked: [] as ShownApp[],
    needed: [] as ShownApp[],
    alone: [] as ShownApp[],
  };
  for (const one of shownApps(map, view, off)) {
    const { key, needs } = one.app;
    const { users, bases } = appTies(map, key);
    const needy =
      needs.some((need) => need.key) ||
      neededBy(map, key).length + users.length + bases.length > 0;
    if (tied.has(key)) rows.linked.push(one);
    else (needy ? rows.needed : rows.alone).push(one);
  }
  return rows;
}

/**
 * Приложения по ту сторону обращений, которых вид не показывает вовсе: из-за
 * самого вида или из-за выключенного канала. `key` — приложение или часть,
 * `from` — кто к нему обращается.
 */
export function hiddenEnds(
  map: SystemMap,
  view: ViewName,
  off: ReadonlySet<string>,
  key: string,
  end: 'from' | 'to',
): { readonly byView: string[]; readonly byChannel: string[] } {
  const other = end === 'from' ? 'to' : 'from';
  const ends = (seen: ViewName, without: ReadonlySet<string>) => [
    ...new Set(
      shownLinks(map, seen, without)
        .filter((link) => [link[other], homeOf(link[other])].includes(key))
        .filter((link) => homeOf(link.from) !== homeOf(link.to))
        .map((link) => homeOf(link[end])),
    ),
  ];
  const shown = new Set(ends(view, off));
  const open = ends('both', off);
  return {
    byView: open.filter((one) => !shown.has(one)),
    byChannel: ends('both', new Set()).filter(
      (one) => !shown.has(one) && !open.includes(one),
    ),
  };
}

/** Выбранная пара без стрелки в виде снимается: сказать о ней нечего */
export function settle(map: SystemMap, state: State): State {
  const { view, off, select } = state;
  if (!select || !('pair' in select)) return state;
  const [from, to] = select.pair;
  const drawn = arrows(map, view, off).some(
    (arrow) => arrow.from === from && arrow.to === to,
  );
  return drawn ? state : { view, off };
}

/** Вид, в котором часть видна: UI-модулю нужен вид с фронтендом */
export function viewFor(
  view: ViewName,
  part: string,
  map: SystemMap,
): ViewName {
  const screen = map.apps.some((app) =>
    app.screens.some((one) => one.key === part),
  );
  return screen ? 'both' : view;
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
