import type { SystemMap } from '../system/system-map.types';
import type { Trace, Way } from './scene/scene.types';
import { appKey, partKey } from './system-box';
import {
  arrows,
  homeOf,
  neededBy,
  neighbours,
  type Selection,
  type State,
  shownApps,
  shownLinks,
} from './system-view';

export function pairKey(from: string, to: string): string {
  return `pair:${from}>${to}`;
}

/** Ключ выбранного на рисунке */
export function keyOf(select: Selection): string {
  if ('part' in select) return partKey(select.part);
  if ('app' in select) return appKey(select.app);
  return pairKey(...select.pair);
}

/** Что выбрано ключом рисунка: приложение, часть или число на линии */
export function selectionOf(key: string): Selection | undefined {
  const [, kind, id = ''] = /^(part|app|pair):(.+)$/s.exec(key) ?? [];
  if (kind === 'part') return { part: id };
  if (kind === 'app') return { app: id };
  const [from, to] = id.split('>');
  return from && to ? { pair: [from, to] } : undefined;
}

/**
 * Что светится вместе с выбранным. Линий между частями на рисунке нет, поэтому
 * сцена называет соседей сама: кто обращается и к кому.
 */
export function systemTraces(
  map: SystemMap,
  { view, off }: State,
): ReadonlyMap<string, Trace> {
  const apps = shownApps(map, view, off);
  const links = shownLinks(map, view, off);
  const pairs = arrows(map, view, off);
  const inside = new Map(
    apps.map(({ app, modules, screens }) => [
      app.key,
      [...modules, ...screens].map((part) => part.key),
    ]),
  );
  /** Линии пар светятся вместе с числом на них. */
  const lines = (from: string, to: string) => {
    const key = pairKey(from, to);
    return { chip: key, edges: [`${key}:from`, `${key}:to`] };
  };
  const traces = new Map<string, Trace>();
  const add = (
    key: string,
    nodes: readonly string[],
    tied: readonly { chip: string; edges: string[] }[],
    ways?: ReadonlyMap<string, Way>,
  ) =>
    traces.set(key, {
      nodes: new Set([key, ...nodes, ...tied.map((one) => one.chip)]),
      edges: new Set(tied.flatMap((one) => one.edges)),
      ...(ways ? { ways } : {}),
    });

  for (const part of [...inside.values()].flat()) {
    const { callers, calls } = neighbours({ ...map, links }, part);
    const near = [...callers, ...calls];
    const ways = waysOf(
      callers.map((link) => link.from),
      calls.map((link) => link.to),
    );
    add(
      partKey(part),
      [...ways.keys()],
      near
        .map((link) => [homeOf(link.from), homeOf(link.to)] as const)
        .filter(([from, to]) => from !== to)
        .map((pair) => lines(...pair)),
      ways,
    );
  }
  for (const { app } of apps) {
    const foreign = links.filter(
      ({ from, to }) =>
        homeOf(from) !== homeOf(to) &&
        [homeOf(from), homeOf(to)].includes(app.key),
    );
    const ways = waysOf(
      foreign.map((link) => link.from).filter((one) => homeOf(one) !== app.key),
      foreign.map((link) => link.to).filter((one) => homeOf(one) !== app.key),
    );
    // Записанная зависимость линией не нарисована — светится само приложение.
    const tied = [
      ...neededBy(map, app.key).map((one) => one.key),
      ...app.needs.flatMap((need) => need.key ?? []),
    ];
    const whole = [app.key, ...tied].flatMap((key) => [
      appKey(key),
      ...(inside.get(key) ?? []).map(partKey),
    ]);
    add(
      appKey(app.key),
      [...ways.keys(), ...whole],
      pairs
        .filter(({ from, to }) => from === app.key || to === app.key)
        .map(({ from, to }) => lines(from, to)),
      ways,
    );
  }
  for (const { from, to } of pairs) {
    const own = links.filter(
      (link) => homeOf(link.from) === from && homeOf(link.to) === to,
    );
    const parts = own.flatMap((link) => [partKey(link.from), partKey(link.to)]);
    add(pairKey(from, to), parts, [lines(from, to)]);
  }
  return traces;
}

function waysOf(
  callers: readonly string[],
  called: readonly string[],
): Map<string, Way> {
  const ways = new Map<string, Way>();
  for (const part of callers) ways.set(partKey(part), 'in');
  for (const part of called) {
    const key = partKey(part);
    ways.set(key, ways.has(key) && ways.get(key) !== 'out' ? 'both' : 'out');
  }
  return ways;
}
