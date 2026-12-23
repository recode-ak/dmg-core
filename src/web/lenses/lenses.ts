import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import { cascadeLens } from './cascade-lens';
import { changesLens } from './changes-lens';
import { gapsLens } from './gaps-lens';
import type { Lens, LensJump } from './lens.types';
import { mapLens } from './map-lens';
import { messagesLens } from './messages-lens';
import { modulesLens } from './modules-lens';
import { nodeLens } from './node-lens';
import { pathLens } from './path-lens';
import { rightsLens } from './rights-lens';
import { scheduleLens } from './schedule-lens';
import { statesLens } from './states-lens';

/** Все взгляды в порядке вкладок и кнопок перехода — единственное место подключения. */
export const LENSES: readonly Lens[] = [
  mapLens,
  cascadeLens,
  changesLens,
  pathLens,
  messagesLens,
  rightsLens,
  scheduleLens,
  statesLens,
  modulesLens,
  gapsLens,
  nodeLens,
];

/** Взгляды, которым в этом графе есть что показать. */
export function lensesFor(g: WebGraph): Lens[] {
  return LENSES.filter(
    (lens) => lens.available?.(g) ?? (lens.subjects?.(g).length ?? 1) > 0,
  );
}

/** Предмет по умолчанию — самый богатый связями. */
export function defaultSubject(g: WebGraph, lens: Lens): string {
  let best = '';
  let top = Number.NEGATIVE_INFINITY;
  for (const { nodes } of lens.subjects?.(g) ?? []) {
    for (const node of nodes) {
      const weight = lens.weight?.(g, node) ?? 0;
      if (weight > top) [best, top] = [node.id, weight];
    }
  }
  return best;
}

export interface LensLink extends LensJump {
  readonly lens: Lens;
}

/** Куда ведёт узел: переходы между взглядами, лучший — первым. */
export function linksOf(
  g: WebGraph,
  lenses: readonly Lens[],
  node: WebNode,
): LensLink[] {
  return lenses.flatMap((lens) => {
    const jump = lens.jump?.(g, node);
    return jump ? [{ ...jump, lens }] : [];
  });
}

/** Куда ведёт найденное: действие — в «Что будет, если…», остальное — в лучший взгляд; разработчика — ко всем связям. */
export function foundLink(
  g: WebGraph,
  lenses: readonly Lens[],
  node: WebNode,
  dev: boolean,
): LensLink | undefined {
  const links = linksOf(g, lenses, node);
  const all = links.find((l) => l.lens.id === 'node');
  if (dev && all) return all;
  return links.find((l) => l.lens.id === 'cascade') ?? links[0];
}
