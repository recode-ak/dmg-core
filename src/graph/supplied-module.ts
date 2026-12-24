import type { GraphNode } from './graph.types';

/**
 * Модуль из пакета: узел `module` со свойством `suppliedBy`. Знание о нём —
 * только у самого узла: потомки словами не названы. Не `ExternalModule` — тот
 * о модуле, реализованном вне приложения (D-37).
 * @see src/graph/docs/state-docs.supplied.test.ts
 */
export class SuppliedModule {
  private constructor() {}

  /** Слова для шапки страницы узла; у прочих узлов — пусто. */
  static words({ kind, props }: GraphNode): readonly string[] {
    return kind === 'module' && typeof props.suppliedBy === 'string'
      ? [`поставляет пакет \`${props.suppliedBy}\``]
      : [];
  }

  /** Свойства узла, уже сказанные словами: «Свойства» их не повторяют. */
  static said(node: GraphNode): readonly string[] {
    return SuppliedModule.words(node).length > 0 ? ['suppliedBy'] : [];
  }
}
