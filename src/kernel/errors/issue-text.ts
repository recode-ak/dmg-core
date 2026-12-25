import * as v from 'valibot';
import { SchemaMark } from '../schema/schema-mark';
import { SensitiveMask } from '../schema/sensitive-mask';
import { IssueWords } from './issue-words';

/** Обход метки на процесс: кэш `contains` живёт в `SchemaMark`. */
const MASK = new SensitiveMask();
const SECRET = new SchemaMark('secret');

/**
 * Текст проблемы валидации. Человеку (`of`) — текст автора схемы, а где его
 * нет — русские слова ядра (`IssueWords`). У поля с `F.sensitive`/`F.secret`
 * по пути — всегда слова ядра (D-86, D-116): автор мог вписать в свой текст
 * введённое. Закрытость по пути консервативна (`SchemaMark.at`): метка в
 * элементе массива или в ветке `variant` закрывает весь элемент. Есть в схеме
 * `F.secret` — и открытое поле не повторяет поданного: в него секрет попадает
 * по ошибке (D-174).
 * @see src/kernel/errors/issue-text.test.ts
 */
export class IssueText {
  private constructor() {}

  /** Для человека: текст автора либо русский текст ядра. */
  static of(schema: v.GenericSchema, issue: v.BaseIssue<unknown>): string {
    const closed = IssueText.closed(schema, issue);
    return closed ||
      IssueText.standard(issue) ||
      (IssueText.echoes(issue) && SECRET.contains(schema))
      ? IssueWords.of(issue, closed)
      : issue.message;
  }

  /**
   * Для разработчика (негодный ответ операции — баг): у открытого поля — текст
   * valibot с полученным значением, оно нигде больше не записано; рядом с
   * `F.secret` — слова ядра.
   */
  static diagnostic(
    schema: v.GenericSchema,
    issue: v.BaseIssue<unknown>,
  ): string {
    const closed = IssueText.closed(schema, issue);
    return closed || SECRET.contains(schema)
      ? IssueWords.of(issue, closed)
      : issue.message;
  }

  /** Чего ждёт поле — без вариантов схемы и введённого. */
  static neutral(issue: v.BaseIssue<unknown>): string {
    return IssueWords.of(issue, true);
  }

  /**
   * Путь — ключами, а не строкой: в ключе бывает точка. Пути нет или в нём не
   * имя и не номер (ключ `Map`, `Set`) — закрыт, если метка есть в схеме.
   */
  private static closed(
    schema: v.GenericSchema,
    issue: v.BaseIssue<unknown>,
  ): boolean {
    const path = v.getDotPath(issue);
    return path
      ? MASK.isSensitive(
          schema,
          (issue.path ?? []).map((item) => String(item.key)),
        )
      : MASK.containsSensitive(schema);
  }

  /** Повторил ли текст поданное; составное значение текстом не сверить. */
  private static echoes({ input, message }: v.BaseIssue<unknown>): boolean {
    if (typeof input === 'string' ? input === '' : typeof input !== 'number') {
      return false;
    }
    return message.includes(String(input));
  }

  /**
   * Текст valibot, а не автора: собран из `expected` и `received` самой
   * проблемы. Текст автора, дословно повторивший этот вид, неотличим и тоже
   * заменяется. Сменит valibot вид — человек увидит английский, а не ошибку.
   */
  private static standard(issue: v.BaseIssue<unknown>): boolean {
    const { message, expected, received } = issue;
    const tail = expected ? `Expected ${expected} but r` : 'R';
    return (
      message.startsWith('Invalid ') &&
      message.endsWith(`: ${tail}eceived ${received}`)
    );
  }
}
