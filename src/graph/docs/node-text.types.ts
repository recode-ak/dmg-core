import type { GraphNode } from '../graph.types';

/**
 * Необязательное у таблицы строк: пути к коду строки, ключи, которые
 * «Свойства» строки пропускают, и описания полей схем.
 */
export type NodeRowOptions = {
  readonly codes?: (node: GraphNode) => readonly string[];
  readonly omit?: (node: GraphNode) => readonly string[];
  readonly fieldNotes?: boolean;
};
