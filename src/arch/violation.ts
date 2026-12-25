/** Правила `rules.md`, которые проверяет `arch:check`. */
export type ArchRule =
  | 'ARC-02'
  | 'ARC-04'
  | 'ARC-05'
  | 'ARC-06'
  | 'ARC-07'
  | 'ARC-08'
  | 'ARC-12'
  | 'ARC-13'
  | 'ARC-14'
  | 'ARC-15'
  | 'ARC-16'
  | 'CODE-01'
  | 'DOM-16'
  | 'ERR-02'
  | 'ERR-04'
  | 'MAN-01'
  | 'MAN-02'
  | 'MAN-03'
  | 'MAN-05'
  | 'MAN-06'
  | 'MAN-08'
  | 'MAN-10'
  | 'MAN-12'
  | 'MAN-13'
  | 'MAN-14'
  | 'MAN-15'
  | 'MAN-16'
  | 'MAN-17'
  | 'TST-07';

/** Префиксы ID правил пакета; поставщику графа они не достаются (ARC-13). */
export const PACKAGE_RULE_PREFIXES = [
  'API',
  'ARC',
  'CODE',
  'DOC',
  'DOM',
  'ERR',
  'MAN',
  'TST',
] as const;

/**
 * Нарушение, найденное `arch:check` (D-97, D-111, D-120): правило пакета или
 * поставщика графа. С записью долга сопоставляется по `file` (абсолютный путь
 * файла-импортёра, нарушения слоёв) или по `node` (id узла, правила графа).
 * У нарушения документов (`docs --check`) `file` — путь документа от корня.
 */
export class Violation {
  constructor(
    readonly rule: string,
    readonly message: string,
    readonly file?: string,
    readonly node?: string,
  ) {}

  /** Нарушение правила графа на узле `node`, без файла (D-120). */
  static atNode(rule: string, message: string, node: string): Violation {
    return new Violation(rule, message, undefined, node);
  }

  /** Строка отчёта: начинается с ID правила. */
  format(): string {
    return `${this.rule}: ${this.message}`;
  }
}
