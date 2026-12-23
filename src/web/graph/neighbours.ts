import type { WebGraph } from './web-graph';
import type { WebNode } from './web-graph.types';

export interface NeighbourGroup {
  readonly kind: string;
  readonly direction: 'in' | 'out';
  readonly nodes: readonly WebNode[];
}

/** Все связи узла по видам. Родитель и вложенные узлы — псевдовиды `parent` и `children`. */
export function neighbours(g: WebGraph, id: string): NeighbourGroup[] {
  const group = (direction: 'in' | 'out'): NeighbourGroup[] => {
    const edges = direction === 'in' ? g.in(id) : g.out(id);
    return [...new Set(edges.map((e) => e.kind))].map((kind) => ({
      kind,
      direction,
      nodes: edges
        .filter((e) => e.kind === kind)
        .map((e) => {
          const other = direction === 'in' ? e.from : e.to;
          return (
            g.node(other) ?? {
              id: other,
              kind: 'external',
              label: other.split('/').at(-1) ?? other,
              description: 'Внешняя ссылка: узла в этом графе нет.',
              props: {},
            }
          );
        }),
    }));
  };
  const node = g.node(id);
  const parent = node?.parent ? g.node(node.parent) : undefined;
  const children = g.children(id);
  return [
    ...(parent
      ? [{ kind: 'parent', direction: 'in' as const, nodes: [parent] }]
      : []),
    ...group('in'),
    ...group('out'),
    ...(children.length > 0
      ? [{ kind: 'children', direction: 'out' as const, nodes: children }]
      : []),
  ];
}
