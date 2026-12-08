import type { GraphNode } from '../graph.types';
import type { GraphProvider } from '../graph-provider';
import { CodePaths } from './code-paths';
import type { CodeCoverage, CodeMiss } from './code-paths.types';
import { DocsDeclarations } from './docs-declarations';
import type { NodeCode } from './node-code-resolver.types';

/**
 * Пути к коду узла от объявления `code` его вида (D-121): «не ищется»
 * (`searched: false`), «найдено» (причин нет) и «промах» (есть причины, пути
 * — найденные слоты). Один вызов `code` на узел: поставщик вправе быть
 * дорогим, а промахи `lookup` копятся по вызовам. Без `codePaths` файлы не
 * читались: искомые узлы — промахи.
 * @see src/graph/docs/node-code-resolver.test.ts
 */
export class NodeCodeResolver {
  private readonly codes = new Map<string, NodeCode>();

  constructor(
    private readonly declarations: DocsDeclarations,
    private readonly codePaths: CodePaths = CodePaths.empty(),
  ) {}

  static of(
    providers: readonly GraphProvider[],
    codePaths?: CodePaths,
  ): NodeCodeResolver {
    return new NodeCodeResolver(DocsDeclarations.of(providers), codePaths);
  }

  // Вызов — методом объявления, как `section`: `code` вправе читать `this`.
  resolve(node: GraphNode): NodeCode {
    const known = this.codes.get(node.id);
    if (known !== undefined) return known;
    const lookup = this.codePaths.lookup();
    const found = this.declarations.get(node.kind)?.code?.(node, lookup);
    const code: NodeCode = {
      searched: found !== undefined,
      paths: [
        ...new Set((found ?? []).filter((path) => typeof path === 'string')),
      ],
      reasons: lookup.misses(),
    };
    this.codes.set(node.id, code);
    return code;
  }

  /**
   * Покрытие путями к коду: узлы, которые ищет `code` их вида; промах —
   * узел, у которого хоть один обязательный слот не дал ровно один файл.
   * Промахи — по `id`.
   */
  coverage(nodes: readonly GraphNode[]): CodeCoverage {
    const searched = nodes.filter((node) => this.resolve(node).searched);
    const misses: CodeMiss[] = searched.flatMap((node) => {
      const { reasons } = this.resolve(node);
      return reasons.length === 0 ? [] : [{ id: node.id, reasons }];
    });
    return {
      total: searched.length,
      misses: misses.sort((a, b) => (a.id === b.id ? 0 : a.id < b.id ? -1 : 1)),
    };
  }
}
