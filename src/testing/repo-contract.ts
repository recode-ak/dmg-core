import { expect, it, describe as suite } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { VersionConflict } from '../app/uow/repository';
import { asNewState } from '../domain/aggregate/aggregate';
import type { MemoryAr, MemorySnapshot } from './memory-repo';
import type {
  ContractRepo,
  RepoContractKit,
  RepoQuery,
  RepoScenario,
} from './repo-contract.types';
import { type TempDir, useTempDir } from './temp-dir';
import { testUuid } from './test-uuid';

export type {
  ContractRepo,
  RepoContractKit,
  RepoQuery,
  RepoScenario,
} from './repo-contract.types';

const FILE = 'rows.json';
const ID = testUuid(1);
const OTHER = testUuid(2);
/** Битая запись (С-6): без базовых полей entity не пройдёт схему state. */
const BROKEN = { uuid: 'not-a-uuid', status: 'nonsense' };

/**
 * Сценарии контракта репозитория на `JsonFile` (D-128): версии, занятый
 * uuid, битая запись, выборки; раскладка файла — массив снимков (D-118).
 * `scenarios()` — для проверки набора мутантами, `describe()` регистрирует
 * их в `bun:test`.
 * @see docs/reference/repo-contract.md
 */
export class RepoContract<
  A extends MemoryAr<S>,
  S extends MemorySnapshot,
  R extends ContractRepo<A>,
> {
  constructor(private readonly kit: RepoContractKit<A, S, R>) {}

  /** Блок `describe` с именем `kit.name`; у каждого теста свой каталог. */
  describe(): void {
    suite(this.kit.name, () => {
      const dir = useTempDir('repo-contract-');
      for (const scenario of this.scenarios()) {
        it(scenario.name, () => scenario.run(dir()));
      }
    });
  }

  scenarios(): readonly RepoScenario[] {
    return [
      {
        name: 'С-1 новый агрегат записывается и читается тем же снимком; нет записи — undefined',
        run: (dir) => this.savesNew(dir),
      },
      {
        name: 'С-2 новый агрегат с занятым uuid — VersionConflict, файл не изменён',
        run: (dir) => this.rejectsTakenUuid(dir),
      },
      {
        name: 'С-3 версия меньше и больше записанной — VersionConflict, файл не изменён',
        run: (dir) => this.rejectsStaleVersion(dir),
      },
      {
        name: 'С-4 версия совпала — запись заменена, соседняя на месте',
        run: (dir) => this.replacesMatching(dir),
      },
      {
        name: 'С-5 восстановленный агрегат без файла — VersionConflict, файл не создан',
        run: (dir) => this.rejectsRestoredWithoutFile(dir),
      },
      {
        name: 'С-6 битая запись — чтение и запись бросают, файл не изменён',
        run: (dir) => this.rejectsBrokenFile(dir),
      },
      ...(this.kit.queries ?? []).flatMap((q) => this.queryScenarios(q)),
    ];
  }

  private async savesNew(dir: TempDir): Promise<void> {
    const repo = this.kit.real(dir.file(FILE));
    expect(await repo.findById(ID)).toBeUndefined();
    const ar = this.fresh(ID);
    await repo.save(ar);
    expect((await repo.findById(ID))?.snapshot()).toEqual(ar.snapshot());
    expect(await repo.findById(OTHER)).toBeUndefined();
    expect(this.readRows(dir)).toHaveLength(1);
  }

  private async rejectsTakenUuid(dir: TempDir): Promise<void> {
    const text = this.writeRows(dir, [this.row(ID, 2)]);
    const repo = this.kit.real(dir.file(FILE));
    await this.expectConflict(repo, this.fresh(ID));
    expect(this.readText(dir)).toBe(text);
  }

  private async rejectsStaleVersion(dir: TempDir): Promise<void> {
    const text = this.writeRows(dir, [this.row(ID, 2)]);
    const repo = this.kit.real(dir.file(FILE));
    await this.expectConflict(repo, this.kit.restore(this.row(ID, 1)));
    await this.expectConflict(repo, this.kit.restore(this.row(ID, 3)));
    expect(this.readText(dir)).toBe(text);
  }

  /** Сохраняемый снимок отличается `updatedAt` — иначе замену не увидеть. */
  private async replacesMatching(dir: TempDir): Promise<void> {
    const other = this.row(OTHER, 3);
    const stored = this.row(ID, 2);
    this.writeRows(dir, [other, stored]);
    const ar = this.kit.restore({
      ...stored,
      updatedAt: Number(stored.updatedAt) + 1,
    });
    await this.kit.real(dir.file(FILE)).save(ar);
    const rows = this.readRows(dir);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.uuid === ID)).toEqual(ar.snapshot());
    expect(rows.find((r) => r.uuid === OTHER)).toEqual(other);
  }

  private async rejectsRestoredWithoutFile(dir: TempDir): Promise<void> {
    const repo = this.kit.real(dir.file(FILE));
    await this.expectConflict(repo, this.kit.restore(this.row(ID, 2)));
    expect(existsSync(dir.file(FILE))).toBe(false);
  }

  private async rejectsBrokenFile(dir: TempDir): Promise<void> {
    const text = this.writeRows(dir, [this.row(ID, 2), BROKEN]);
    const repo = this.kit.real(dir.file(FILE));
    await expect(repo.findById(ID)).rejects.toThrow();
    await expect(repo.save(this.fresh(OTHER))).rejects.toThrow();
    expect(this.readText(dir)).toBe(text);
  }

  /** С-7: выборка на настоящем и, кроме `on: 'real'`, на фейке. */
  private queryScenarios(q: RepoQuery<S, R>): RepoScenario[] {
    const real: RepoScenario = {
      name: `С-7 ${q.name} — настоящий`,
      run: async (dir) => {
        this.writeRows(dir, q.rows);
        this.expectFound(q, await q.ask(this.kit.real(dir.file(FILE))));
      },
    };
    const fake = this.kit.fake;
    if (fake === undefined || q.on === 'real') return [real];
    const onFake: RepoScenario = {
      name: `С-7 ${q.name} — фейк`,
      run: async () => {
        const repo = fake();
        repo.seed(...q.rows);
        this.expectFound(q, await q.ask(repo));
      },
    };
    return [real, onFake];
  }

  private expectFound(
    q: RepoQuery<S, R>,
    found: readonly { uuid: string }[],
  ): void {
    const uuids = found.map((f) => f.uuid);
    if (q.order === 'any') {
      expect(uuids.toSorted()).toEqual(q.expect.toSorted());
    } else {
      expect(uuids).toEqual([...q.expect]);
    }
  }

  private async expectConflict(repo: R, ar: A): Promise<void> {
    await expect(repo.save(ar)).rejects.toBeInstanceOf(VersionConflict);
  }

  /**
   * Новый агрегат образца: `sample` вернул агрегат — он; снимок — `restore`
   * снимка с меткой нового. `restore`, теряющий метку, — исключение.
   */
  private fresh(uuid: string): A {
    const sample = this.kit.sample(uuid);
    if (isAggregate<A, S>(sample)) return sample;
    const ar = this.kit.restore(asNewState(sample));
    if (ar.storedVersion !== undefined) {
      throw new Error(
        `${this.kit.name}: restore снимка потерял метку нового (storedVersion = ${ar.storedVersion}) — sample — агрегатом`,
      );
    }
    return ar;
  }

  /** Сырая запись: снимок нового агрегата с версией `version`. */
  private row(uuid: string, version: number): S {
    return { ...this.fresh(uuid).snapshot(), version };
  }

  /** Кладёт записи в файл; возвращает его текст для сравнения после. */
  private writeRows(dir: TempDir, rows: readonly unknown[]): string {
    const text = JSON.stringify(rows);
    writeFileSync(dir.file(FILE), text);
    return text;
  }

  private readText(dir: TempDir): string {
    return readFileSync(dir.file(FILE), 'utf8');
  }

  private readRows(dir: TempDir): MemorySnapshot[] {
    return JSON.parse(this.readText(dir));
  }
}

/** Агрегат, а не снимок: у снимка (данные JSON) метода `snapshot` нет. */
function isAggregate<A extends MemoryAr<S>, S extends MemorySnapshot>(
  sample: A | S,
): sample is A {
  return typeof (sample as Partial<A>).snapshot === 'function';
}
