import type { Scene } from './scene.types';

/** Как назвать словами то, что стоит на рисунке под этим ключом. */
export function nameOf(
  { nodes, bands, edges }: Pick<Scene, 'nodes' | 'bands' | 'edges'>,
  key: string,
): string | undefined {
  const own = (at: string): string | undefined =>
    nodes.find((node) => node.key === at)?.title ??
    bands.find((band) => band.key === at)?.title;
  const edge = edges.find((one) => one.key === key || one.grip === key);
  if (!edge) return own(key);
  const { from, to } = edge;
  return `«${own(from) ?? from}» → «${own(to) ?? to}»`;
}
