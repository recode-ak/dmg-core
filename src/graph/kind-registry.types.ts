import type * as v from 'valibot';

/** Описание вида без схемы свойств — запись в `Graph.providers` и в шапке документа. */
export type GraphKindInfo = {
  readonly kind: string;
  readonly label: string;
  readonly description: string;
};

/**
 * Пометка вида связи для запросов к графу (D-123): `calls` — начало обращается
 * к концу и зависит от него; `depends` — начало зависит от конца; `launches` —
 * начало запускает конец; `launchedBy` — конец запускает начало. Нет поля —
 * навигация, состав, отрицание: запросы такую связь не обходят.
 */
export type GraphEdgeImpact = 'calls' | 'depends' | 'launches' | 'launchedBy';

/** Вид узла в `Graph.providers`; `partOfParent` — изменение узла затрагивает хозяина (`parent`). */
export type GraphNodeKindInfo = GraphKindInfo & {
  readonly partOfParent?: boolean;
};

/** Вид ребра в `Graph.providers` с пометкой для запросов. */
export type GraphEdgeKindInfo = GraphKindInfo & {
  readonly impact?: GraphEdgeImpact;
};

type KindProps = {
  readonly props?: v.GenericSchema<Record<string, unknown>>;
};

export type GraphKindSpec = GraphKindInfo & KindProps;

export type GraphNodeKindSpec = GraphNodeKindInfo & KindProps;

export type GraphEdgeKindSpec = GraphEdgeKindInfo & KindProps;

export type GraphKinds = {
  readonly nodes: readonly GraphNodeKindSpec[];
  readonly edges: readonly GraphEdgeKindSpec[];
};

export type RegisteredKind = GraphKindSpec & { readonly provider: string };
