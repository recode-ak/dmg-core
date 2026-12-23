import * as v from 'valibot';
import type { Command } from '#core/domain/contracts/command';
import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import type { AnyUseCaseDef } from '#core/domain/contracts/use-case-def';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { serializeError } from '#core/kernel/errors/serialize-error';
import { ok } from '#core/kernel/result/result';
import type { Trace } from '#core/kernel/trace/trace';
import type { ModuleApi } from '../client/module-api';
import type { ModuleDeps } from '../context';
import {
  type AnyModuleFromDef,
  ModuleFromDef,
} from '../module/module-from-def';
import { Admission, issues } from '../use-case/admission';

/** Клиент внешнего модуля: `ModuleApi` или обёртка над ним. */
export type ModuleClient<
  M extends AnyModuleDef = AnyModuleDef,
  U extends Identified = Identified,
> = Pick<ModuleApi<M, U>, 'dispatch'>;

/**
 * Модуль, живущий в другом приложении, для `ApiApp`: вместо реализаций UC —
 * прокси над `client`. Остальной код зовёт его фасадом, как свой. `def` —
 * договор (`external: true` без ER и Job), иначе исключение сборки.
 *
 * Допуск и вход проверяются до сети, ответ — по схеме выхода: сервис может
 * быть другой версии. Выход разбирают обе стороны одной схемой, поэтому
 * `v.transform` в нём обязан быть идемпотентным: иначе ответ молча другой.
 */
export function remoteModule<M extends AnyModuleDef, U extends Identified>(
  def: M,
  client: ModuleClient<M, U>,
  deps: ModuleDeps,
): AnyModuleFromDef<U> {
  if (!def.external || def.reactions.length + def.jobs.length > 0) {
    throw new Error(
      `remoteModule: модуль ${def.name} — не внешний контракт: нужен external: true без ER и Job`,
    );
  }
  const { logger } = deps.app;
  // Команду собирает прокси по имени UC из того же Def — тип `M` стёрт.
  const remote = client as ModuleClient<AnyModuleDef, U>;
  const proxyOf = (uc: AnyUseCaseDef) =>
    class {
      readonly def = uc;

      async handle(input: unknown, caller: Caller<U>, trace: Trace) {
        const kind = Admission.kind(uc, caller);
        if (!kind.ok) return kind;
        const delegate = Admission.delegate(uc, caller);
        if (!delegate.ok) return delegate;
        const parsed = Admission.input(uc, input);
        if (!parsed.ok) return parsed;
        const source = `${def.name}.${uc.name}`;
        try {
          // Вход — исходный: сервис разбирает его своей схемой сам.
          const res = await remote.dispatch(
            { uc: uc.name, input } as Command,
            caller,
            trace,
          );
          if (!res.ok) return res;
          const output = v.safeParse(uc.output, res.value);
          if (output.success) return ok(output.output);
          logger.error(source, 'Ответ сервиса не по договору', {
            issues: issues(uc.output, output),
          });
        } catch (error) {
          logger.error(
            source,
            'Непредвиденный сбой клиента',
            serializeError(error),
          );
        }
        return CoreErrors.SERVER_INTERNAL.err();
      }
    };
  const useCases = Object.fromEntries(
    def.useCases.map((uc) => [uc.name, proxyOf(uc)]),
  );
  // Карта из данных: `ModuleMap` по стёртому Def не выражается.
  return new ModuleFromDef(
    def as AnyModuleDef,
    { useCases, reactions: {}, jobs: {} } as never,
    deps,
  ) as unknown as AnyModuleFromDef<U>;
}
