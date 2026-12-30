import type { PersonCaller, Result } from 'dmg-core';
import type {
  AppMode,
  Clock,
  DelegationClaim,
  DelegationDenied,
  EventBus,
  Logger,
  Trace,
} from 'dmg-core/app';
import type { AppUser } from '../../platform/kernel/app-user';

/**
 * Окружение приложения (D-50) — простые данные: раннер собирает их из
 * окружения процесса, приложение само окружение не читает (ARC-09).
 */
export type AppEnv = {
  readonly mode: AppMode;
  /** Каталог данных: лог операций — `oplog/`, хранилища модулей — рядом. */
  readonly dataDir: string;
};

/**
 * Подмена портов контекста — для тестов и встраивания. Не задан — боевой:
 * `InProcEventBus`, `ConsoleLogger`, `systemClock`.
 */
export type AppPorts = {
  readonly bus?: EventBus;
  readonly logger?: Logger;
  readonly clock?: Clock;
};

/**
 * Резолвер `Caller` (D-89): идентичность из транспорта → человек на входе;
 * `trace` — для вызова модуля пользователей. Заявка `claim`: отказ —
 * `DELEGATION_DENIED` в `Result`, тихого входа «как сам себе» нет.
 */
export type CallerResolver = {
  resolve(
    uuid: string | undefined,
    trace: Trace,
    claim?: DelegationClaim,
  ): Promise<Result<PersonCaller<AppUser>, DelegationDenied>>;
};
