import type { GraphRule } from '../../graph/graph-rule.types';

/** Чего не хватает приложению, чтобы описание агента работало. */
export type AgentGaps = {
  readonly app: string;
  /**
   * `AgentModuleDef` в составе приложения; `taken` — под именем `agent` там
   * другой модуль.
   */
  readonly module: 'present' | 'absent' | 'taken';
  /** Имена открытых операций, которых в приложении нет. */
  readonly missing: readonly string[];
};

/**
 * `AGT-02`: модуль `agent` и всё открытое агенту есть в приложении. Префикс
 * `AGT` принадлежит поставщику агента (ARC-13); отступлений долгом нет. Без
 * модуля о прочем не говорится: рёбер всё равно нет.
 */
export class AgentAppRule implements GraphRule {
  readonly id = 'AGT-02';

  constructor(private readonly gaps: AgentGaps) {}

  check(): readonly string[] {
    const { app, module, missing } = this.gaps;
    if (module === 'taken') {
      return [
        `имя agent в приложении ${app} занято своим модулем: модуль агента берётся из dmg-core/agent как есть (AgentModuleDef), свой переименуй`,
      ];
    }
    if (module === 'absent') {
      return [
        `модуля agent нет в приложении ${app}: добавь AgentModuleDef в modules`,
      ];
    }
    return missing.map(
      (name) =>
        `операция ${name} открыта агенту, но её нет в приложении ${app}: добавь её модуль в modules или убери из описания`,
    );
  }
}
