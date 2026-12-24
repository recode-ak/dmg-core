import { EDGE, NODE } from './kinds';
import type { WebGraph } from './web-graph';
import type { WebNode } from './web-graph.types';

/** Сценарии, которые описаны, но в приложение не включены: человеку недоступны. */
export function omittedStories(g: WebGraph): ReadonlySet<string> {
  return new Set(
    g
      .ofKind(NODE.story)
      .filter((s) => g.sources(s.id, EDGE.omits).length > 0)
      .map((s) => s.id),
  );
}

/** Сколько сценариев доступно человеку и сколько описано сверх того. */
export function countStories(
  stories: readonly WebNode[],
  omitted: ReadonlySet<string>,
): { readonly live: number; readonly off: number } {
  const off = stories.filter((s) => omitted.has(s.id)).length;
  return { live: stories.length - off, off };
}

/** « (ещё 3 в приложение не включены)» — одними словами на карте и в показе. */
export function offWords(off: number): string {
  if (off === 0) return '';
  return ` (ещё ${off} в приложение не ${off === 1 ? 'включён' : 'включены'})`;
}
