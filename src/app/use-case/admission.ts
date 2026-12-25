import * as v from 'valibot';
import type { AnyUseCaseDef } from '#core/domain/contracts/use-case-def';
import type { Caller } from '#core/kernel/caller/caller';
import { type CoreError, CoreErrors } from '#core/kernel/errors/core-errors';
import { IssuePath } from '#core/kernel/errors/issue-path';
import { IssueText } from '#core/kernel/errors/issue-text';
import { ok, type Result } from '#core/kernel/result/result';
import { SecretSchema } from '#core/kernel/schema/secret-schema';

/**
 * Допуск к UC по его Def, до загрузки: одни и те же проверки у реализации
 * (`UseCaseFromDef`) и у прокси внешнего модуля (`remoteModule`).
 */
export const Admission = {
  /** Вид вызывающего — из `callers` Def (заместитель — `user`, D-89). */
  kind(def: AnyUseCaseDef, caller: Caller): Result<void, CoreError> {
    if (!def.callers.includes(caller.declaredKind())) {
      return CoreErrors.UNAUTHORIZED.err({ callerKind: caller.kind });
    }
    return ok();
  },

  /**
   * Сужения для заместителя (D-89) — по исходному человеку, поэтому и за
   * `SystemCaller`.
   */
  delegate(def: AnyUseCaseDef, caller: Caller): Result<void, CoreError> {
    const person = caller.person();
    if (person?.kind !== 'delegate') return ok();
    if (def.personal) {
      return CoreErrors.UNAUTHORIZED.err({
        callerKind: caller.kind,
        reason: 'personal',
      });
    }
    if (person.readOnly && def.type === 'command') {
      return CoreErrors.UNAUTHORIZED.err({
        callerKind: caller.kind,
        reason: 'readOnly',
      });
    }
    return ok();
  },

  /** Вход по схеме Def; иначе `INPUT_VALIDATION` с путями полей. */
  input<D extends AnyUseCaseDef>(
    def: D,
    input: unknown,
  ): Result<v.InferOutput<D['input']>, CoreError> {
    const parsed = checked(def.input, input);
    if (!parsed.success) {
      return CoreErrors.INPUT_VALIDATION.err({
        issues: issues(def.input, parsed, IssueText.of),
      });
    }
    return ok(parsed.output);
  },
};

/**
 * `safeParse`, чьё исключение секрета не несёт: проверка автора бросила — в
 * тексте бывает поданное, а он уходит в логгер (D-174). Вид остаётся.
 */
export function checked<S extends v.GenericSchema>(
  schema: S,
  value: unknown,
): v.SafeParseResult<S> {
  try {
    return v.safeParse(schema, value);
  } catch (error) {
    if (SecretSchema.of(schema) === undefined) throw error;
    const name = error instanceof Error ? error.name : typeof error;
    throw new Error(
      `Проверка схемы бросила ${name}; текст скрыт: в схеме F.secret`,
    );
  }
}

type Issue = { readonly path: string; readonly message: string };

/**
 * Замечания схемы без значений помеченных полей (D-86, D-124, D-174). `text` — кому
 * пишем: вход читает вызвавший (`IssueText.of`), негодный ответ — разработчик.
 */
export function issues(
  schema: v.GenericSchema,
  failure: { readonly issues: readonly v.BaseIssue<unknown>[] },
  text = IssueText.diagnostic,
): Issue[] {
  return failure.issues.map((issue) => ({
    path: IssuePath.of(schema, issue),
    message: text(schema, issue),
  }));
}
