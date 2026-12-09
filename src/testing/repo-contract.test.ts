import { describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import { JsonFile } from '#core/app/storage/json-file';
import { VersionConflict } from '#core/app/uow/repository';
import { TaskJsonRepo } from './example/backend/todo/infra/task.json-repo';
import type { TaskRepo } from './example/backend/todo/task/task.repo';
import { TaskRepoFake } from './example/backend/todo/task/task.repo.fake';
import { TaskAr, TaskState } from './example/platform/domain/todo/index';
import { expectOk } from './expect-result';
import { RepoContract } from './repo-contract';
import type { RepoContractKit, RepoQuery } from './repo-contract.types';
import { TempDir } from './temp-dir';

const T0 = Date.UTC(2026, 9, 1);
const OWNER = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
const STRANGER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const ASSIGNEE = '1c7a3d2f-9b5e-4a4c-8d3f-2e6b8c0f4a21';
const U1 = '0b6f2c1e-8a4d-4f3b-9c2e-1d5a7b9e3f10';
const U2 = '2d4e6f80-1a3b-4c5d-8e7f-9a0b1c2d3e4f';
const U3 = '3e5f7081-2b4c-4d6e-9f80-0b1c2d3e4f50';
const U4 = '4f608192-3c5d-4e7f-8091-1c2d3e4f5061';

const row = (
  uuid: string,
  status: TaskState['status'],
  ownerId = OWNER,
): TaskState => ({
  uuid,
  ownerId,
  title: 'Задача',
  status,
  createdAt: T0,
  updatedAt: T0,
  version: 0,
});

type Q = RepoQuery<TaskState, TaskRepo>;

const queries: readonly Q[] = [
  {
    name: 'findActiveByOwner',
    rows: [
      row(U1, 'open'),
      row(U2, 'done'),
      row(U3, 'archived'),
      row(U4, 'open', STRANGER),
    ],
    ask: (repo) => repo.findActiveByOwner(OWNER),
    expect: [U1, U2],
  },
  {
    name: 'findDone',
    rows: [row(U1, 'open'), row(U2, 'done'), row(U3, 'archived')],
    ask: (repo) => repo.findDone(),
    expect: [U2],
  },
  {
    name: 'findActiveByParticipant',
    rows: [
      row(U1, 'open', ASSIGNEE),
      {
        ...row(U2, 'open'),
        assignment: { assigneeId: ASSIGNEE, assignedAt: T0 },
      },
      row(U3, 'archived', ASSIGNEE),
      row(U4, 'open'),
    ],
    ask: (repo) => repo.findActiveByParticipant(ASSIGNEE),
    expect: [U1, U2],
    on: 'real',
  },
];

const kit = (
  overrides: Partial<RepoContractKit<TaskAr, TaskState, TaskRepo>> = {},
): RepoContractKit<TaskAr, TaskState, TaskRepo> => ({
  name: 'TaskJsonRepo',
  real: (path) => new TaskJsonRepo(path),
  fake: () => new TaskRepoFake(),
  sample: (uuid) =>
    expectOk(TaskAr.create({ uuid, ownerId: OWNER, title: 'Хлеб' }, T0)),
  restore: TaskAr.restore,
  queries,
  ...overrides,
});

/** Имена сценариев, чей `run` бросил; каждый сценарий — в своём каталоге. */
async function failures(
  contract: RepoContract<TaskAr, TaskState, TaskRepo>,
): Promise<string[]> {
  const failed: string[] = [];
  for (const scenario of contract.scenarios()) {
    using dir = TempDir.create('repo-contract-');
    try {
      await scenario.run(dir);
    } catch {
      failed.push(scenario.name);
    }
  }
  return failed;
}

/** Мутант версионной части: настоящий репозиторий без фейка и выборок. */
const mutantKit = (real: (path: string) => TaskRepo) =>
  kit({ real, fake: undefined, queries: undefined });

/** Базовый мутант: свой доступ к файлу и разбор строк. */
class Mutant extends TaskJsonRepo {
  protected readonly raw: JsonFile;
  constructor(path: string) {
    super(path);
    this.raw = new JsonFile(path);
  }
  protected async allRows(): Promise<TaskState[]> {
    const data = await this.raw.read();
    return data === undefined ? [] : v.parse(v.array(TaskState), data);
  }
  protected async validRows(): Promise<TaskState[]> {
    const data = await this.raw.read();
    if (!Array.isArray(data)) return [];
    return data.flatMap((r) => {
      const parsed = v.safeParse(TaskState, r);
      return parsed.success ? [parsed.output] : [];
    });
  }
}

/** М-2: запись читается без `version`. */
class StoredWithoutVersion extends Mutant {
  protected override async stored(uuid: string) {
    const found = (await this.allRows()).find((r) => r.uuid === uuid);
    return found && { ...found, version: undefined };
  }
}

/** М-4: запись дописывается, прежняя не удаляется. */
class WriteAppends extends Mutant {
  protected override async write(ar: TaskAr) {
    await this.raw.write([...(await this.allRows()), ar.snapshot()]);
  }
}

/** М-5: в файл пишется только текущий агрегат. */
class WriteOnlyCurrent extends Mutant {
  protected override async write(ar: TaskAr) {
    await this.raw.write([ar.snapshot()]);
  }
}

/** М-6: `save` без сверки версии. */
class SaveWithoutCheck extends Mutant {
  override async save(ar: TaskAr) {
    await this.write(ar);
  }
}

/** М-8: `save` сначала пишет, потом сверяет. */
class SaveWritesThenChecks extends Mutant {
  override async save(ar: TaskAr) {
    const before = await this.stored(ar.uuid);
    await this.write(ar);
    const ok =
      ar.storedVersion === undefined
        ? before === undefined
        : before !== undefined && (before.version ?? 0) === ar.storedVersion;
    if (!ok) throw new VersionConflict(this.aggregate, ar.uuid);
  }
}

/** М-9: `write` теряет поле снимка. */
class WriteLosesField extends Mutant {
  protected override async write(ar: TaskAr) {
    const rows = (await this.allRows()).filter((r) => r.uuid !== ar.uuid);
    await this.raw.write([...rows, { ...ar.snapshot(), ownerId: undefined }]);
  }
}

/** М-10: `findById` игнорирует uuid. */
class FindByIdIgnoresUuid extends Mutant {
  override async findById(_uuid: string) {
    const first = (await this.allRows())[0];
    return first && TaskAr.restore(first);
  }
}

/** М-11: `save` нового агрегата пишет без сверки — перезаписывает занятый uuid. */
class SaveNewOverwrites extends Mutant {
  override async save(ar: TaskAr) {
    if (ar.storedVersion === undefined) return this.write(ar);
    return super.save(ar);
  }
}

/** М-7: `findById` отбрасывает невалидные записи вместо ошибки. */
class FindByIdSkipsBroken extends Mutant {
  override async findById(uuid: string) {
    const found = (await this.validRows()).find((r) => r.uuid === uuid);
    return found && TaskAr.restore(found);
  }
}

/** М-7б: чтение для `save` отбрасывает невалидное, запись затирает файл. */
class SaveOverBroken extends Mutant {
  protected override async stored(uuid: string) {
    return (await this.validRows()).find((r) => r.uuid === uuid);
  }
  protected override async write(ar: TaskAr) {
    const rows = (await this.validRows()).filter((r) => r.uuid !== ar.uuid);
    await this.raw.write([...rows, ar.snapshot()]);
  }
}

/** М-12: `findActiveByOwner` не отфильтровывает архивные. */
class OwnerQueryKeepsArchived extends Mutant {
  override async findActiveByOwner(ownerId: string) {
    const rows = await this.allRows();
    return rows.filter((r) => r.ownerId === ownerId).map(TaskAr.restore);
  }
}

/** М-13: `where` фейка с неверным предикатом (владелец не проверяется). */
class FakeOwnerQueryWrongPredicate extends TaskRepoFake {
  override findActiveByOwner = async (_ownerId: string) =>
    this.where(() => true).filter((task) => task.isActive());
}

const versionMutants: readonly [string, (path: string) => TaskRepo][] = [
  ['М-2: stored отдаёт запись без version', (p) => new StoredWithoutVersion(p)],
  ['М-4: write дописывает без удаления прежней', (p) => new WriteAppends(p)],
  ['М-5: write пишет только текущий агрегат', (p) => new WriteOnlyCurrent(p)],
  ['М-6: save не проверяет версию', (p) => new SaveWithoutCheck(p)],
  [
    'М-7: findById отбрасывает невалидные записи',
    (p) => new FindByIdSkipsBroken(p),
  ],
  [
    'М-7б: save читает и пишет только валидные записи',
    (p) => new SaveOverBroken(p),
  ],
  [
    'М-8: save сначала пишет, потом сверяет',
    (p) => new SaveWritesThenChecks(p),
  ],
  ['М-9: write теряет поле снимка', (p) => new WriteLosesField(p)],
  ['М-10: findById игнорирует uuid', (p) => new FindByIdIgnoresUuid(p)],
  [
    'М-11: save нового агрегата перезаписывает занятый uuid',
    (p) => new SaveNewOverwrites(p),
  ],
];

describe('RepoContract — эталон', () => {
  const reference = new RepoContract(kit());

  it('набор не пуст, имена сценариев уникальны', () => {
    const names = reference.scenarios().map((s) => s.name);
    expect(names.length).toBeGreaterThan(0);
    expect(new Set(names).size).toBe(names.length);
  });

  it('TaskJsonRepo и TaskRepoFake проходят все сценарии', async () => {
    expect(reference.scenarios().length).toBeGreaterThan(0);
    expect(await failures(reference)).toEqual([]);
  });

  it('выборка на real и fake — по сценарию на каждую, on: real — только на real', () => {
    const names = reference.scenarios().map((s) => s.name);
    const count = (q: Q) => names.filter((n) => n.includes(q.name)).length;
    for (const q of queries) {
      expect(count(q)).toBe(q.on === 'real' ? 1 : 2);
    }
  });

  it('без фейка выборки идут только на настоящем репозитории', () => {
    const names = new RepoContract(kit({ fake: undefined }))
      .scenarios()
      .map((s) => s.name);
    for (const q of queries) {
      expect(names.filter((n) => n.includes(q.name))).toHaveLength(1);
    }
  });
});

describe('RepoContract — мутанты наследника', () => {
  for (const [name, real] of versionMutants) {
    it(`ловит: ${name}`, async () => {
      const contract = new RepoContract(mutantKit(real));
      expect(contract.scenarios().length).toBeGreaterThan(0);
      expect((await failures(contract)).length).toBeGreaterThan(0);
    });
  }

  it('ловит М-12: выборка настоящего репозитория с неверным фильтром', async () => {
    const contract = new RepoContract(
      kit({ real: (p) => new OwnerQueryKeepsArchived(p), fake: undefined }),
    );
    const failed = await failures(contract);
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.every((n) => n.includes('findActiveByOwner'))).toBe(true);
  });

  it('ловит М-13: выборка фейка с неверным предикатом', async () => {
    const contract = new RepoContract(
      kit({ fake: () => new FakeOwnerQueryWrongPredicate() }),
    );
    const failed = await failures(contract);
    expect(failed.some((n) => n.includes('findActiveByOwner'))).toBe(true);
  });

  it('каждый базовый сценарий (не выборка) роняется хотя бы одним мутантом', async () => {
    const all = new RepoContract(kit()).scenarios();
    const base = all
      .map((s) => s.name)
      .filter((n) => !queries.some((q) => n.includes(q.name)));
    expect(base.length).toBeGreaterThan(0);
    const caught = new Set<string>();
    for (const [, real] of versionMutants) {
      for (const n of await failures(new RepoContract(mutantKit(real)))) {
        caught.add(n);
      }
    }
    expect(base.filter((n) => !caught.has(n))).toEqual([]);
  });
});
