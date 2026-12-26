import type { Repository } from '../app/uow/repository';
import type { MemoryAr, MemorySnapshot } from './memory-repo';
import type { TempDir } from './temp-dir';

/** Репозиторий для набора: порт модуля (`Repository` плюс `findById`). */
export type ContractRepo<A> = Repository<A> & {
  findById(uuid: string): Promise<A | undefined>;
};

/**
 * Выборка `find*` репозитория: данные, вызов, ожидаемые uuid. Выполняется на
 * настоящем репозитории и на фейке (кроме `on: 'real'`).
 */
export type RepoQuery<S, R> = {
  readonly name: string;
  /** Снимки, валидные по схеме; кладутся в хранилище (настоящий) или `seed` (фейк). */
  readonly rows: readonly S[];
  readonly ask: (repo: R) => Promise<readonly { uuid: string }[]>;
  /** Uuid ожидаемых записей. */
  readonly expect: readonly string[];
  /** `listed` (по умолчанию) — в порядке `expect`; `any` — без учёта порядка. */
  readonly order?: 'listed' | 'any';
  /** `real` — только настоящий: на фейке ответ задаёт тест (`unanswered`). */
  readonly on?: 'both' | 'real';
};

/** Что наследник сообщает набору о своём репозитории. */
export type RepoContractKit<
  A extends MemoryAr<S>,
  S extends MemorySnapshot,
  R extends ContractRepo<A>,
> = {
  /** Имя блока `describe`, обычно `'WishJsonRepo'`. */
  readonly name: string;
  /** Новый репозиторий на файле во временном каталоге: массив или база. */
  readonly real: (filePath: string) => R;
  /** Фейк (наследник `MemoryRepo`); нет — выборки только на настоящем. */
  readonly fake?: () => R & { seed(...rows: S[]): unknown };
  /**
   * Образец с этим uuid, валидный по схеме: новый агрегат (`storedVersion` не
   * задан) или снимок — тогда новый агрегат строит набор через `restore`
   * (агрегат без `create`, D-136).
   */
  readonly sample: (uuid: string) => A | S;
  /** Как `restore` Ar и как у `MemoryRepo`. */
  readonly restore: (snapshot: S) => A;
  readonly queries?: readonly RepoQuery<S, R>[];
};

/** Сценарий набора: бросает исключение при нарушении контракта. */
export type RepoScenario = {
  readonly name: string;
  readonly run: (dir: TempDir) => Promise<void>;
};
