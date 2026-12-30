import {
  CoreErrors,
  GuestCaller,
  ok,
  type PersonCaller,
  type Result,
  UserCaller,
} from 'dmg-core';
import type { DelegationClaim, DelegationDenied, Trace } from 'dmg-core/app';
import type { AppUser } from '../../platform/kernel/app-user';
import type { CallerResolver } from './app.types';

/** Единственный канал, с которого заглушка принимает uuid. */
const TRUSTED_CHANNEL = 'cli';

/**
 * Резолвер `Caller` (D-50) — заглушка до модуля пользователей: нет uuid —
 * гость; uuid с канала `cli` — `UserCaller` на веру; с другого — исключение
 * (ERR-01); заявка — `DELEGATION_DENIED` `disabled`. Почему так —
 * guides/project.md пакета dmg-core.
 */
export class AppCallerResolver implements CallerResolver {
  // TODO: после модуля пользователей — `UserCaller` через `api.dispatch`
  // от `SystemCaller` `kind: 'app'`; делегирование — `DelegationCheck` с
  // портом `DelegationStore`; образец — учебное приложение.
  async resolve(
    uuid: string | undefined,
    trace: Trace,
    claim?: DelegationClaim,
  ): Promise<Result<PersonCaller<AppUser>, DelegationDenied>> {
    if (claim) return CoreErrors.DELEGATION_DENIED.err({ reason: 'disabled' });
    if (uuid === undefined) return ok(new GuestCaller());
    if (trace.channel?.name !== TRUSTED_CHANNEL) {
      throw new Error(
        `Резолвер Caller: uuid принимается только с канала ${TRUSTED_CHANNEL} — подключи модуль пользователей`,
      );
    }
    return ok(new UserCaller({ uuid, hasRole: () => false }));
  }
}
