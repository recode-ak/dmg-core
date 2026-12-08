import type { GraphNode } from '../graph.types';

/** Необязательное у таблицы строк: пути к коду строки и описания полей схем в «Свойствах». */
export type NodeRowOptions = {
  readonly codes?: (node: GraphNode) => readonly string[];
  readonly fieldNotes?: boolean;
};
