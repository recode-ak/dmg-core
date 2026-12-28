import type { AnyAggregateDef } from '#core/domain/aggregate/aggregate-def';
import { Lock } from './lock';
import type { Repository, StoredRecord, Versioned } from './repository.types';

export type {
  ModuleStore,
  Repository,
  StoredRecord,
  StoredRepository,
  Versioned,
} from './repository.types';

/**
 * Версия в хранилище не совпала с `storedVersion` агрегата (D-36): запись
 * изменили параллельно. Бросает репозиторий; UoW превращает в `VERSION_CONFLICT`.
 */
export class VersionConflict extends Error {
  constructor(
    readonly aggregate: AnyAggregateDef,
    readonly uuid: string,
  ) {
    super(`Конфликт версии: ${aggregate.name} ${uuid} изменён параллельно`);
    this.name = 'VersionConflict';
  }
}

/**
 * Сервис за репозиторием не ответил (D-180): бросает репозиторий; операция
 * отвечает `SERVICE_UNAVAILABLE { service }`. `service` — имя внешнего модуля;
 * `cause` — только `Error`.
 */
export class ServiceUnavailable extends Error {
  constructor(
    readonly service: string,
    options?: { readonly cause?: Error | undefined },
  ) {
    super(`Сервис недоступен: ${service}`, options);
    this.name = 'ServiceUnavailable';
  }
}

/**
 * База репозитория с оптимистичной блокировкой (D-36): `save` под замком
 * (`Lock`) читает запись хранилища (`stored`), сверяет версию и пишет
 * агрегат (`write`). Наследник реализует только чтение записи и запись —
 * чтение, сверка и запись атомарны в процессе.
 */
export abstract class VersionedRepository<A extends Versioned>
  implements Repository<A>
{
  abstract readonly aggregate: AnyAggregateDef;
  private readonly lock = new Lock();

  save(ar: A): Promise<void> {
    return this.lock.run(async () => {
      this.checkVersion(ar, await this.stored(ar.uuid));
      await this.write(ar);
    });
  }

  /** Запись с этим uuid в хранилище; нет записи — `undefined`. */
  protected abstract stored(uuid: string): Promise<StoredRecord | undefined>;

  /** Записать снапшот агрегата (новую запись или поверх прежней). */
  protected abstract write(ar: A): Promise<void>;

  /**
   * `stored` — запись с uuid агрегата или `undefined`. У нового агрегата
   * записи быть не должно, у восстановленного её версия (без поля — 0) равна
   * загруженной; иначе — `VersionConflict`.
   * @see src/app/uow/repository.test.ts
   */
  private checkVersion(ar: A, stored: StoredRecord | undefined): void {
    const ok =
      ar.storedVersion === undefined
        ? stored === undefined
        : stored !== undefined && (stored.version ?? 0) === ar.storedVersion;
    if (!ok) throw new VersionConflict(this.aggregate, ar.uuid);
  }
}
