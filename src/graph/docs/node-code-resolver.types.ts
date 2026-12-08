/** Код узла дерева состояния: искался ли, пути для вывода, причины промахов по слотам. */
export type NodeCode = {
  readonly searched: boolean;
  readonly paths: readonly string[];
  readonly reasons: readonly string[];
};
