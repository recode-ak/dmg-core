// Раскладки хранилища под набором `RepoContract`: массив снимков в `JsonFile`
// и база модуля. База узнаётся по репозиторию, без `bun:sqlite`.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { StoredRepository } from '../app/uow/repository';
import type { MemoryAr, MemorySnapshot } from './memory-repo';
import type { ContractRepo } from './repo-contract.types';

/** Как набор кладёт, читает и пишет записи репозитория. */
type Access<A, S, R> = {
  /** Кладёт записи в пустое хранилище. */
  put(rows: readonly S[]): Promise<void>;
  /** Запись агрегата проверяемым репозиторием. */
  save(repo: R, ar: A): Promise<void>;
  /** Лежащая запись; нет — `undefined`. */
  stored(uuid: string): Promise<unknown>;
  /** То, что отказ в записи не вправе изменить. */
  content(...uuids: string[]): Promise<unknown>;
  /** Хранилище появилось или запись в нём есть. */
  touched(uuid: string): Promise<boolean>;
};

export type FileLayout<A, S, R> = Access<A, S, R> & {
  readonly kind: 'file';
  text(): string;
  rows(): MemorySnapshot[];
};

export type BaseLayout<A, S, R> = Access<A, S, R> & {
  readonly kind: 'base';
};

export type RepoLayout<A, S, R> = FileLayout<A, S, R> | BaseLayout<A, S, R>;

type Spec<A, S, R> = {
  readonly path: string;
  readonly real: (path: string) => R;
  /** Новый агрегат из снимка — чтобы положить запись в базу. */
  readonly added: (row: S) => A;
};

/** Репозиторий с `store` и `writeOf` — в базе, как его узнаёт `UoW`. */
export function layoutOf<
  A extends MemoryAr<S>,
  S extends MemorySnapshot,
  R extends ContractRepo<A>,
>(spec: Spec<A, S, R>): RepoLayout<A, S, R> {
  const repo = spec.real(spec.path);
  return 'store' in repo && 'writeOf' in repo
    ? baseLayout(spec)
    : fileLayout(spec);
}

function fileLayout<A, S, R extends ContractRepo<A>>({
  path,
}: Spec<A, S, R>): FileLayout<A, S, R> {
  const text = () => readFileSync(path, 'utf8');
  const rows = (): MemorySnapshot[] => JSON.parse(text());
  return {
    kind: 'file',
    text,
    rows,
    async put(records) {
      writeFileSync(path, JSON.stringify(records));
    },
    save: (repo, ar) => repo.save(ar),
    stored: async (uuid) => rows().find((r) => r.uuid === uuid),
    content: async () => text(),
    touched: async () => existsSync(path),
  };
}

function baseLayout<
  A extends MemoryAr<S>,
  S extends MemorySnapshot,
  R extends ContractRepo<A>,
>({ path, real, added }: Spec<A, S, R>): BaseLayout<A, S, R> {
  const based = (repo: R) => repo as R & StoredRepository<A>;
  const save = async (repo: R, ...ars: A[]) => {
    const { store, writeOf } = based(repo);
    await store.commit(
      ars.map((ar) => writeOf.call(repo, ar)),
      [],
    );
  };
  const stored = async (uuid: string) =>
    (await real(path).findById(uuid))?.snapshot();
  return {
    kind: 'base',
    put: (records) => save(real(path), ...records.map(added)),
    save: (repo, ar) => save(repo, ar),
    stored,
    content: (...uuids) => Promise.all(uuids.map(stored)),
    touched: async (uuid) => (await stored(uuid)) !== undefined,
  };
}
