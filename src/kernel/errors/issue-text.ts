import * as v from 'valibot';
import { SensitiveMask } from '../schema/sensitive-mask';

/** Обход метки на процесс: кэш `contains` живёт в `SchemaMark`. */
const MASK = new SensitiveMask();

/**
 * Текст проблемы валидации без значения у закрытых полей (D-86, D-116): у
 * поля с `F.sensitive`/`F.secret` по пути — нейтральный текст, у открытого —
 * текст valibot как есть. Закрытость по пути консервативна (`SchemaMark.at`):
 * метка в элементе массива или в ветке `variant` закрывает весь элемент.
 * @see src/kernel/errors/issue-text.test.ts
 */
export class IssueText {
  /** `expected`, который не раскрывает ни значение, ни литерал схемы. */
  private static readonly SAFE_EXPECTED = [
    /^[A-Za-z_]+$/,
    /^(<=|>=|<|>)-?\d+(\.\d+)?$/,
  ];

  private constructor() {}

  /** Пустой путь (`getDotPath` → `null`) — закрыт, если метка есть в схеме. */
  static of(schema: v.GenericSchema, issue: v.BaseIssue<unknown>): string {
    const path = v.getDotPath(issue) ?? '';
    const closed =
      path === ''
        ? MASK.containsSensitive(schema)
        : MASK.isSensitive(schema, path);
    return closed ? IssueText.neutral(issue) : issue.message;
  }

  /** Нейтральный текст: тип проблемы и безопасный `expected`; `received` — никогда. */
  static neutral(issue: v.BaseIssue<unknown>): string {
    const { expected } = issue;
    const safe =
      expected !== null &&
      IssueText.SAFE_EXPECTED.some((pattern) => pattern.test(expected));
    return safe
      ? `Значение не подходит (${issue.type}, ожидается ${expected})`
      : `Значение не подходит (${issue.type})`;
  }
}
