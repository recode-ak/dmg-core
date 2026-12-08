import type { GraphNode } from '../graph.types';
import type { QueryRef } from './graph-query.types';

/**
 * Разрешение `id` из ввода (D-123): `found` — полным `id` или хвостом из
 * последних сегментов; `ambiguous` — хвост у нескольких узлов, `more` — сколько
 * не показано; `unknown` — ближайшие; `invalid` — ввод не по правилу `id`.
 */
export type IdResolution =
  | {
      readonly status: 'found';
      readonly node: GraphNode;
      readonly match: 'full' | 'tail';
    }
  | {
      readonly status: 'ambiguous';
      readonly candidates: readonly QueryRef[];
      readonly more: number;
    }
  | { readonly status: 'unknown'; readonly nearest: readonly QueryRef[] }
  | { readonly status: 'invalid'; readonly reason: string };
