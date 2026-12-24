import type { Graph } from '../graph';
import type { GraphNode } from '../graph.types';
import { GraphId } from '../graph-id';
import type { IdResolution } from './graph-id-resolver.types';
import type { QueryRef } from './graph-query.types';
import { QueryKinds } from './query-kinds';

/** Кандидат в ближайшие: ярус 0 — подстрока, 1 — опечатка. */
type Near = {
  readonly node: GraphNode;
  readonly tier: number;
  readonly distance: number;
};

/**
 * Узел графа по вводу человека (D-123): полный `id` побеждает хвост; иначе —
 * узлы, у которых последние сегменты равны вводу (регистр значим). Внешние
 * `id` не узлы и не разрешаются. Ближайшие — по тем же последним сегментам
 * без учёта регистра: подстрока раньше опечатки, затем расстояние и `id`.
 * @see src/graph/query/graph-id-resolver.test.ts
 */
export class GraphIdResolver {
  private static readonly CANDIDATES = 10;
  private static readonly NEAREST = 5;

  private readonly kinds: QueryKinds;

  constructor(private readonly graph: Graph) {
    this.kinds = new QueryKinds(graph);
  }

  resolve(input: string): IdResolution {
    if (input === '') return { status: 'invalid', reason: 'пустой ввод' };
    const segments = input.split('/');
    const bad = segments.find((segment) => !GraphId.isSegment(segment));
    if (bad !== undefined) {
      return {
        status: 'invalid',
        reason:
          bad === ''
            ? `«${input}»: пустой сегмент id`
            : `«${input}»: сегмент «${bad}» не по правилу сегмента id`,
      };
    }
    const full = this.graph.node(input);
    if (full !== undefined)
      return { status: 'found', node: full, match: 'full' };
    const tails = this.graph
      .nodes()
      .filter((node) => GraphIdResolver.tail(node, segments.length) === input);
    const [only] = tails;
    if (only !== undefined && tails.length === 1) {
      return { status: 'found', node: only, match: 'tail' };
    }
    if (tails.length > 1) {
      const shown = tails.slice(0, GraphIdResolver.CANDIDATES);
      return {
        status: 'ambiguous',
        candidates: shown.map((node) => this.kinds.ref(node)),
        more: tails.length - shown.length,
      };
    }
    return { status: 'unknown', nearest: this.nearest(input, segments.length) };
  }

  // Узлы `graph.nodes()` уже по `GraphId.compare`: стабильная сортировка
  // сохраняет этот порядок при равных ярусе и расстоянии. Узлы короче ввода
  // не берутся: иначе предки вытеснили бы опечатку в полном `id`.
  private nearest(input: string, size: number): QueryRef[] {
    const wanted = input.toLowerCase();
    const limit = Math.max(2, Math.floor(wanted.length / 3));
    const near: Near[] = this.graph.nodes().flatMap((node) => {
      if (node.id.split('/').length < size) return [];
      const tail = GraphIdResolver.tail(node, size).toLowerCase();
      const gap = Math.abs(wanted.length - tail.length);
      // У подстроки расстояние равно разнице длин; у прочих оно не меньше её —
      // квадратичный подсчёт нужен, только пока разница в пределе.
      if (tail.includes(wanted) || wanted.includes(tail)) {
        return [{ node, tier: 0, distance: gap }];
      }
      if (gap > limit) return [];
      const distance = GraphIdResolver.distance(wanted, tail);
      return distance <= limit ? [{ node, tier: 1, distance }] : [];
    });
    return near
      .sort((a, b) => a.tier - b.tier || a.distance - b.distance)
      .slice(0, GraphIdResolver.NEAREST)
      .map(({ node }) => this.kinds.ref(node));
  }

  /** Последние `size` сегментов `id`; у короткого `id` — весь. */
  private static tail(node: GraphNode, size: number): string {
    return node.id.split('/').slice(-size).join('/');
  }

  // Расстояние Левенштейна: вставка, удаление и замена — по единице.
  private static distance(a: string, b: string): number {
    let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const current = [i];
      for (let j = 1; j <= b.length; j++) {
        const replace =
          (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
        const remove = (previous[j] ?? 0) + 1;
        const insert = (current[j - 1] ?? 0) + 1;
        current.push(Math.min(replace, remove, insert));
      }
      previous = current;
    }
    return previous[b.length] ?? 0;
  }
}
