// Результаты запросов к графу (D-123) — простые данные: без Map и классов, без
// ключей со значением `undefined`; `--json` отдаёт их как есть.
import type { NodeCode } from '../docs/node-code-resolver.types';

/** Узел в ответе запроса: `id`, вид с подписью и подпись узла. */
export type QueryRef = {
  readonly id: string;
  readonly kind: string;
  readonly kindLabel: string;
  readonly label: string;
  /** Узел внешнего модуля или сам модуль; у своих ключа нет. */
  readonly external?: true;
};

/** Ответ поиска: сколько подошло всего и первые из них. */
export type SearchResult = {
  readonly total: number;
  readonly nodes: readonly (QueryRef & { readonly description: string })[];
};

/** Узел с хозяином; `code` — только у запроса с `NodeCodeResolver`. */
export type QueryNode = QueryRef & {
  readonly parent?: QueryRef;
  readonly code?: NodeCode;
};

/** Вид ребра с подписью. */
export type QueryEdge = {
  readonly kind: string;
  readonly label: string;
};

/** Второй конец связи; у внешнего `id` узла нет, `owner` — часть хозяина, чьё это ребро. */
export type EdgeEnd = {
  readonly id: string;
  readonly node?: QueryNode;
  readonly owner?: QueryRef;
};

/** Связи одного вида; `hidden` — сколько концов срезал предел. */
export type EdgeGroup = {
  readonly edge: QueryEdge;
  readonly total: number;
  readonly ends: readonly EdgeEnd[];
  readonly hidden: number;
};

/** Предел концов на группу; не задан — все. */
export type ShowOptions = {
  readonly limit?: number;
};

export type ShowResult = {
  readonly node: QueryNode & { readonly description: string };
  readonly outgoing: readonly EdgeGroup[];
  readonly incoming: readonly EdgeGroup[];
};

/** Вызывающий; `calls` — кого из потомков внешнего модуля-цели он зовёт. */
export type WhoCallsCaller = QueryNode & {
  readonly calls?: readonly string[];
};

export type WhoCallsGroup = {
  readonly edge: QueryEdge;
  readonly callers: readonly WhoCallsCaller[];
};

/** Кто обращается к узлу; `total` — разных вызывающих. */
export type WhoCallsResult = {
  readonly target: QueryNode;
  readonly total: number;
  readonly groups: readonly WhoCallsGroup[];
};

/** Строка `impact`: `through` — `id` предшественника; у подъёма к хозяину `edge` нет. */
export type ImpactRow = {
  readonly node: QueryNode;
  readonly depth: number;
  readonly through: string;
  readonly edge?: QueryEdge;
};

/** Сколько строк каждой группы у вида узла; виды без строк не входят. */
export type ImpactTotal = {
  readonly kind: string;
  readonly kindLabel: string;
  readonly dependents: number;
  readonly launches: number;
};

export type ImpactResult = {
  readonly target: QueryNode;
  readonly dependents: readonly ImpactRow[];
  readonly launches: readonly ImpactRow[];
  readonly totals: readonly ImpactTotal[];
};
