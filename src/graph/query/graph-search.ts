import type { Graph } from '../graph';
import type { SearchResult } from './graph-query.types';
import { QueryKinds } from './query-kinds';

/**
 * Узлы графа по словам человека: подходит узел, у которого каждое слово есть в
 * `id`, подписи, подписи вида или описании; `ё` — это `е`, у русского слова
 * отброшено окончание. Раньше — где больше слов в подписи или конце `id`, при
 * равенстве — порядок графа.
 * @see src/graph/query/graph-search.test.ts
 */
export class GraphSearch {
  private readonly kinds: QueryKinds;

  constructor(private readonly graph: Graph) {
    this.kinds = new QueryKinds(graph);
  }

  find(words: string, limit = 20): SearchResult {
    const stems = GraphSearch.stems(words);
    if (stems.length === 0) return { total: 0, nodes: [] };
    const found = this.graph.nodes().flatMap((node) => {
      const text = GraphSearch.fold(
        `${node.id} ${node.label} ${this.kinds.nodeLabel(node.kind)} ${node.description}`,
      );
      if (!stems.every((stem) => text.includes(stem))) return [];
      const name = GraphSearch.fold(
        `${node.id.slice(node.id.lastIndexOf('/') + 1)} ${node.label}`,
      );
      return [{ node, score: stems.filter((s) => name.includes(s)).length }];
    });
    // Сортировка стабильна: при равенстве остаётся порядок графа.
    found.sort((a, b) => b.score - a.score);
    return {
      total: found.length,
      nodes: found.slice(0, limit).map(({ node }) => ({
        ...this.kinds.ref(node),
        description: node.description,
      })),
    };
  }

  private static fold(text: string): string {
    return text.toLowerCase().replaceAll('ё', 'е');
  }

  private static stems(words: string): string[] {
    return GraphSearch.fold(words)
      .split(/[^\p{L}\p{N}_-]+/u)
      .filter((word) => /[\p{L}\p{N}]/u.test(word))
      .map((word) => {
        if (!/^[\p{Script=Cyrillic}-]+$/u.test(word)) return word;
        if (word.length > 5) return word.slice(0, -2);
        return word.length > 3 ? word.slice(0, -1) : word;
      });
  }
}
