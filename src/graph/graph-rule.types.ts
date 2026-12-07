import type { Graph } from './graph';

/**
 * Нарушение правила графа на узле (D-120): `node` — id узла, о котором
 * говорит `message`. По нему запись долга с полем «Узел» снимает нарушение.
 */
export type GraphFinding = {
  readonly message: string;
  readonly node: string;
};

/**
 * Правило поставщика над графом приложения (D-97, D-120). Возвращает
 * сообщения без ID: `ArchChecker` приписывает правилу `id`, чужой ID выдать
 * нельзя. `debt: true` — нарушение с узлом (`GraphFinding`) снимает запись
 * долга с полем «Узел»; строка — нарушение без узла, не снимается.
 */
export type GraphRule = {
  /** ID правила: `<ПРЕФИКС>-<NN>` (ARC-13). */
  readonly id: string;
  /** Правило допускает отступление записью долга по узлу (D-120). */
  readonly debt?: boolean;
  check(graph: Graph): readonly (string | GraphFinding)[];
};
