import type { Band, Scene, SceneNode } from './scene.types';

/** Что подсветить вместе с выбранным: узлы и линии. */
export interface Trace {
  readonly nodes: ReadonlySet<string>;
  readonly edges: ReadonlySet<string>;
}

/** Узел стоит в рамке. */
export function isInside(node: SceneNode, band: Band): boolean {
  return (
    node.x > band.x &&
    node.x < band.x + band.w &&
    node.y > band.y &&
    node.y < band.y + band.h
  );
}

/** След узла, линии или рамки; ключа нет в сцене — `undefined`. */
export function traceOf(scene: Scene, key: string): Trace | undefined {
  const band = scene.bands.find((b) => b.key === key);
  if (band) return bandTrace(scene, band);
  const edge = scene.edges.find((e) => e.key === key);
  if (edge) {
    return {
      nodes: new Set([edge.from, edge.to]),
      edges: new Set([edge.key]),
    };
  }
  if (!scene.nodes.some((node) => node.key === key)) return undefined;
  const nodes = new Set([key]);
  const edges = new Set<string>();
  const shapes = new Map(scene.nodes.map((n) => [n.key, n.shape]));
  for (const [near, far] of [
    ['from', 'to'],
    ['to', 'from'],
  ] as const) {
    const seen = new Set([key]);
    for (const at of seen) {
      for (const link of scene.edges) {
        if (link[near] !== at) continue;
        edges.add(link.key);
        nodes.add(link[far]);
        // Короткая подпись — часть линии: через неё идём дальше даже к соседям.
        if (scene.trace === 'path' || shapes.get(link[far]) === 'chip') {
          seen.add(link[far]);
        }
      }
    }
  }
  return { nodes, edges };
}

function bandTrace(scene: Scene, band: Band): Trace {
  const inside = new Set(
    scene.nodes.filter((node) => isInside(node, band)).map((node) => node.key),
  );
  const near = scene.edges.filter(
    (e) => inside.has(e.from) || inside.has(e.to),
  );
  return {
    nodes: new Set([...inside, ...near.flatMap((e) => [e.from, e.to])]),
    edges: new Set(near.map((e) => e.key)),
  };
}
