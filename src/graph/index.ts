// dmg-core/graph — ядро графа (D-92): узлы и рёбра от поставщиков, подъём,
// монтирование, документ формата 1; о слоях и домене ядро не знает. Рядом —
// поставщик домена и граф приложения (D-95, `./domain`), нормализация Def,
// индекс Def для проверок архитектуры, дерево состояния (D-121, `./docs`) и
// запросы к графу по пометкам видов (`./query`).

export { type AnyOperationDef, DefIndex } from './def-index';
export { CodePaths } from './docs/code-paths';
export type {
  CodeCoverage,
  CodeLayout,
  CodeMiss,
  CodeSearch,
} from './docs/code-paths.types';
export { DocsDeclarations } from './docs/docs-declarations';
export { DocsGenError } from './docs/docs-gen-error';
export type {
  DocsFile,
  GraphDocsCode,
  GraphDocsCodeQuery,
  GraphDocsContext,
  GraphDocsKind,
  GraphDocsLayout,
  GraphDocsPlace,
  GraphDocsRootQuery,
} from './docs/graph-docs.types';
export { NodeCodeResolver } from './docs/node-code-resolver';
export type { NodeCode } from './docs/node-code-resolver.types';
export { StateDocs } from './docs/state-docs';
export { AppGraph } from './domain/app-graph';
export { DomainIds } from './domain/domain-ids';
export { DOMAIN_KINDS, DOMAIN_PROVIDER } from './domain/domain-kinds';
export { DomainProvider } from './domain/domain-provider';
export type { GraphApp } from './domain/graph-app.types';
export { PROCESS_KINDS, PROCESS_PROVIDER } from './domain/process-kinds';
export { ProcessProvider } from './domain/process-provider';
export { Graph } from './graph';
export type {
  GraphAppInfo,
  GraphEdge,
  GraphEdgeInput,
  GraphNode,
  GraphNodeInput,
  GraphProps,
  GraphProviderInfo,
  LiftedEdge,
} from './graph.types';
export { GraphBuilder } from './graph-builder';
export { GRAPH_FORMAT, GraphDocument } from './graph-document';
export type { GraphDocumentJson } from './graph-document.types';
export { GraphError } from './graph-error';
export type { GraphErrorCode } from './graph-error.types';
export { GraphId } from './graph-id';
export type { GraphContribution, GraphProvider } from './graph-provider';
export type { GraphFinding, GraphRule } from './graph-rule.types';
export { KindRegistry } from './kind-registry';
export type {
  GraphEdgeImpact,
  GraphEdgeKindInfo,
  GraphEdgeKindSpec,
  GraphKindInfo,
  GraphKindSpec,
  GraphKinds,
  GraphNodeKindInfo,
  GraphNodeKindSpec,
  RegisteredKind,
} from './kind-registry.types';
export {
  type AnyDef,
  type NormalizedAggregate,
  type NormalizedApp,
  type NormalizedDef,
  type NormalizedDomainRule,
  type NormalizedError,
  type NormalizedEvent,
  type NormalizedEventReaction,
  type NormalizedJob,
  type NormalizedModule,
  type NormalizedPolicy,
  type NormalizedRule,
  type NormalizedRules,
  type NormalizedUseCase,
  normalize,
} from './normalize';
export { GraphIdResolver } from './query/graph-id-resolver';
export type { IdResolution } from './query/graph-id-resolver.types';
export { GraphQuery } from './query/graph-query';
export type {
  EdgeEnd,
  EdgeGroup,
  ImpactResult,
  ImpactRow,
  ImpactTotal,
  QueryEdge,
  QueryNode,
  QueryRef,
  ShowOptions,
  ShowResult,
  WhoCallsGroup,
  WhoCallsResult,
} from './query/graph-query.types';
export type {
  LayerAccess,
  LayerAxis,
  LayerEntry,
  LayerOthers,
  SourceLayer,
} from './source-layer.types';
