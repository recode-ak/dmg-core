import type { Graph } from './graph';
import type { GraphNode } from './graph.types';

/**
 * Что в графе внешнее (D-37): узел `module` с `external: true` и все его
 * потомки. Единственное место, где это решается: запросы и `docs gen` говорят
 * о внешнем словами `LABEL`. Не `Graph.externals()` — то концы рёбер без узла.
 * @see src/graph/external-module.test.ts
 */
export class ExternalModule {
  /** Слова, которыми внешнее названо в тексте запросов и на страницах состояния. */
  static readonly LABEL = 'внешний модуль';

  private constructor() {}

  /** Сам узел или его предок — внешний модуль. */
  static holds(graph: Graph, node: GraphNode): boolean {
    return [node, ...graph.ancestors(node.id)].some(ExternalModule.declares);
  }

  /**
   * Что `impact` и `who-calls` считают одной целью: у самого внешнего модуля —
   * он и все потомки (изнутри сервис не разбирают: меняется весь), у прочих
   * узлов — только сам узел.
   */
  static scope(graph: Graph, node: GraphNode): readonly GraphNode[] {
    if (!ExternalModule.declares(node)) return [node];
    const nodes = [node];
    for (const { id } of nodes) nodes.push(...graph.children(id));
    return nodes;
  }

  /** Свойства узла, уже сказанные словами: «Свойства» и таблица их не повторяют. */
  static said(node: GraphNode): readonly string[] {
    return ExternalModule.declares(node) ? ['external'] : [];
  }

  /** Вид другого поставщика со свойством `external` — не модуль домена. */
  private static declares({ kind, props }: GraphNode): boolean {
    return kind === 'module' && props.external === true;
  }
}
