import { expect, it, describe as suite } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { VersionConflict } from '../app/uow/repository';
import { asNewState } from '../domain/aggregate/aggregate';
import type { MemoryAr, MemorySnapshot } from './memory-repo';
import { layoutOf, type RepoLayout } from './repo-contract.layouts';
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
 * Сценарии контракта репозитория (D-128): версии, занятый uuid, битая запись,
 * выборки. Раскладку набор узнаёт по репозиторию: в базе модуля или массив
 * снимков в `JsonFile` (D-118). `scenarios()` — для проверки набора мутантами, `describe()` регистрирует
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
    const layout = this.layout(dir);
    const repo = this.repo(dir);
    expect(await repo.findById(ID)).toBeUndefined();
    const ar = this.fresh(ID);
    await layout.save(repo, ar);
    expect((await repo.findById(ID))?.snapshot()).toEqual(ar.snapshot());
    expect(await repo.findById(OTHER)).toBeUndefined();
    if (layout.kind === 'file') expect(layout.rows()).toHaveLength(1);
  }

  private async rejectsTakenUuid(dir: TempDir): Promise<void> {
    const layout = this.layout(dir);
    await layout.put([this.row(ID, 2)]);
    const before = await layout.content(ID);
    await this.expectConflict(layout, this.repo(dir), this.fresh(ID));
    expect(await layout.content(ID)).toEqual(before);
  }

  private async rejectsStaleVersion(dir: TempDir): Promise<void> {
    const layout = this.layout(dir);
    await layout.put([this.row(ID, 2)]);
    const before = await layout.content(ID);
    const repo = this.repo(dir);
    for (const version of [1, 3]) {
      const stale = this.kit.restore(this.row(ID, version));
      await this.expectConflict(layout, repo, stale);
    }
    expect(await layout.content(ID)).toEqual(before);
  }

  /** Сохраняемый снимок отличается `updatedAt` — иначе замену не увидеть. */
  private async replacesMatching(dir: TempDir): Promise<void> {
    const layout = this.layout(dir);
    const other = this.row(OTHER, 3);
    const stored = this.row(ID, 2);
    await layout.put([other, stored]);
    const ar = this.kit.restore({
      ...stored,
      updatedAt: Number(stored.updatedAt) + 1,
    });
    await layout.save(this.repo(dir), ar);
    if (layout.kind === 'file') expect(layout.rows()).toHaveLength(2);
    expect(await layout.stored(ID)).toEqual(ar.snapshot());
    expect(await layout.stored(OTHER)).toEqual(other);
  }

  private async rejectsRestoredWithoutFile(dir: TempDir): Promise<void> {
    const layout = this.layout(dir);
    const restored = this.kit.restore(this.row(ID, 2));
    await this.expectConflict(layout, this.repo(dir), restored);
    expect(await layout.touched(ID)).toBe(false);
  }

  /**
   * В массиве битая запись — отказ всему файлу; в базе — только её чтению:
   * соседняя читается, новая пишется.
   */
  private async rejectsBrokenFile(dir: TempDir): Promise<void> {
    const layout = this.layout(dir);
    const repo = this.repo(dir);
    if (layout.kind === 'file') {
      await layout.put([this.row(ID, 2)]);
      const text = JSON.stringify([...layout.rows(), BROKEN]);
      writeFileSync(dir.file(FILE), text);
      await expect(repo.findById(ID)).rejects.toThrow();
      await expect(repo.save(this.fresh(OTHER))).rejects.toThrow();
      expect(layout.text()).toBe(text);
      return;
    }
    const neighbour = this.row(ID, 2);
    await layout.put([neighbour]);
    await layout.save(repo, this.misnamed(BROKEN.uuid));
    await expect(repo.findById(BROKEN.uuid)).rejects.toThrow();
    expect((await repo.findById(ID))?.snapshot()).toEqual(neighbour);
    const ar = this.fresh(OTHER);
    await layout.save(repo, ar);
    expect(await layout.stored(OTHER)).toEqual(ar.snapshot());
  }

  /** С-7: выборка на настоящем и, кроме `on: 'real'`, на фейке. */
  private queryScenarios(q: RepoQuery<S, R>): RepoScenario[] {
    const real: RepoScenario = {
      name: `С-7 ${q.name} — настоящий`,
      run: async (dir) => {
        await this.layout(dir).put(q.rows);
        this.expectFound(q, await q.ask(this.repo(dir)));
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

  private async expectConflict(
    layout: RepoLayout<A, S, R>,
    repo: R,
    ar: A,
  ): Promise<void> {
    await expect(layout.save(repo, ar)).rejects.toBeInstanceOf(VersionConflict);
  }

  private repo(dir: TempDir): R {
    return this.kit.real(dir.file(FILE));
  }

  private layout(dir: TempDir): RepoLayout<A, S, R> {
    return layoutOf({
      path: dir.file(FILE),
      real: this.kit.real,
      added: (row) => this.added(row),
    });
  }

  /**
   * Новый агрегат образца: `sample` вернул агрегат — он; снимок — `restore`
   * снимка с меткой нового. `restore`, теряющий метку, — исключение.
   */
  private fresh(uuid: string): A {
    const sample = this.kit.sample(uuid);
    return isAggregate<A, S>(sample) ? sample : this.added(sample);
  }

  /** Новый агрегат из снимка: `restore` снимка с меткой нового. */
  private added(snapshot: S): A {
    const ar = this.kit.restore(asNewState(snapshot));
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

  /**
   * Новый агрегат с негодным uuid: через `restore` такой не построить —
   * подменяются uuid и снимок готового.
   */
  private misnamed(uuid: string): A {
    const ar = this.fresh(testUuid(3));
    return Object.create(ar, {
      uuid: { value: uuid },
      snapshot: { value: () => ({ ...ar.snapshot(), uuid }) },
    });
  }
}

/** Агрегат, а не снимок: у снимка (данные JSON) метода `snapshot` нет. */
function isAggregate<A extends MemoryAr<S>, S extends MemorySnapshot>(
  sample: A | S,
): sample is A {
  return typeof (sample as Partial<A>).snapshot === 'function';
}
