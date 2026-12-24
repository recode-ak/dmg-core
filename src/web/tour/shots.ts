import type { Scene } from '../scene/scene.types';
import { isInside, traceOf } from '../scene/trace';
import type { Shot } from './tour.types';

/** Свет на узлах и линиях между ними; огоньки и камера — на новых узлах, если они названы. */
export function lightOn(
  scene: Scene,
  keys: Iterable<string>,
  fresh?: ReadonlySet<string>,
): Shot {
  const nodes = new Set(keys);
  const between = scene.edges.filter(
    (e) => nodes.has(e.from) && nodes.has(e.to),
  );
  const news = fresh
    ? between.filter((e) => fresh.has(e.to) || fresh.has(e.from))
    : between;
  return {
    lit: { nodes, edges: new Set(between.map((e) => e.key)) },
    fresh: new Set(news.map((e) => e.key)),
    frame: fresh
      ? new Set([...fresh, ...news.flatMap((e) => [e.from, e.to])])
      : nodes,
  };
}

/** Свет на узле или рамке вместе со всем, что с ними связано. */
export function lightAround(scene: Scene, key: string): Shot {
  const lit = traceOf(scene, key);
  if (!lit) return {};
  const band = scene.bands.find((b) => b.key === key);
  const inside = band ? scene.nodes.filter((n) => isInside(n, band)) : [];
  return {
    lit,
    fresh: lit.edges,
    frame: new Set([...lit.nodes, ...inside.map((n) => n.key), key]),
  };
}

/** Свет на этапе пути: откуда пришли основным ходом и куда отсюда можно попасть. */
export function lightNear(scene: Scene, key: string): Shot {
  const chips = new Set(
    scene.nodes.filter((n) => n.shape === 'chip').map((n) => n.key),
  );
  const out = scene.edges.filter((e) => e.from === key);
  const own = new Set(out.map((e) => e.to).filter((to) => chips.has(to)));
  const edges = scene.edges.filter(
    (e) =>
      e.from === key || own.has(e.from) || (e.to === key && !chips.has(e.from)),
  );
  const nodes = new Set([key, ...edges.flatMap((e) => [e.from, e.to])]);
  const lines = new Set(edges.map((e) => e.key));
  return { lit: { nodes, edges: lines }, fresh: lines, frame: nodes };
}

/** Свет на нескольких узлах со всем, что к ним ведёт; камера видит сцену целиком. */
export function lightEnds(scene: Scene, keys: readonly string[]): Shot {
  const traces = keys.flatMap((key) => traceOf(scene, key) ?? []);
  if (traces.length === 0) return {};
  const nodes = new Set(traces.flatMap((t) => [...t.nodes]));
  const edges = new Set(traces.flatMap((t) => [...t.edges]));
  return { lit: { nodes, edges }, fresh: edges };
}
