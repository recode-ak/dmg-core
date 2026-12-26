import { describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import { SqliteStore, type SqliteWrite } from '#core/app/sqlite/index';
import { JsonFile } from '#core/app/storage/json-file';
import { VersionConflict } from '#core/app/uow/repository';
import { TaskJsonRepo } from './example/backend/todo/infra/task.json-repo';
import { TaskSqliteRepo } from './example/backend/todo/infra/task.sqlite-repo';
import type { TaskRepo } from './example/backend/todo/task/task.repo';
import { TaskRepoFake } from './example/backend/todo/task/task.repo.fake';
import { TodoModuleDef } from './example/platform/domain/todo/contract';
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

/**
 * М-9б: `findById` отдаёт снимок с другим допустимым значением поля — ловит
 * только сверка прочитанного снимка с записанным (С-1): С-4 читает файл.
 */
class FindByIdDistortsField extends Mutant {
  override async findById(uuid: string) {
    const found = (await this.allRows()).find((r) => r.uuid === uuid);
    return found && TaskAr.restore({ ...found, title: 'Чужое' });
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

/** Мутант версионной части → сценарии, которые он роняет (номера С-n). */
const versionMutants: readonly [
  string,
  (path: string) => TaskRepo,
  readonly string[],
][] = [
  [
    'М-2: stored отдаёт запись без version',
    (p) => new StoredWithoutVersion(p),
    ['С-4'],
  ],
  [
    'М-4: write дописывает без удаления прежней',
    (p) => new WriteAppends(p),
    ['С-4'],
  ],
  [
    'М-5: write пишет только текущий агрегат',
    (p) => new WriteOnlyCurrent(p),
    ['С-4'],
  ],
  [
    'М-6: save не проверяет версию',
    (p) => new SaveWithoutCheck(p),
    ['С-2', 'С-3', 'С-5'],
  ],
  [
    'М-7: findById отбрасывает невалидные записи',
    (p) => new FindByIdSkipsBroken(p),
    ['С-6'],
  ],
  [
    'М-7б: save читает и пишет только валидные записи',
    (p) => new SaveOverBroken(p),
    ['С-6'],
  ],
  [
    'М-8: save сначала пишет, потом сверяет',
    (p) => new SaveWritesThenChecks(p),
    ['С-2', 'С-3', 'С-5'],
  ],
  [
    'М-9: write теряет поле снимка',
    (p) => new WriteLosesField(p),
    ['С-1', 'С-4'],
  ],
  [
    'М-9б: findById искажает поле допустимым значением',
    (p) => new FindByIdDistortsField(p),
    ['С-1'],
  ],
  [
    'М-10: findById игнорирует uuid',
    (p) => new FindByIdIgnoresUuid(p),
    ['С-1'],
  ],
  [
    'М-11: save нового агрегата перезаписывает занятый uuid',
    (p) => new SaveNewOverwrites(p),
    ['С-2'],
  ],
];

/** Номер сценария из имени: `С-4 …` → `С-4`. */
const numberOf = (name: string) => name.slice(0, name.indexOf(' '));

describe('RepoContract — эталон', () => {
  const reference = new RepoContract(kit());

  it('набор не пуст, имена сценариев уникальны', () => {
    const names = reference.scenarios().map((s) => s.name);
    expect(names.length).toBeGreaterThan(0);
    expect(new Set(names).size).toBe(names.length);
  });

  it('TaskJsonRepo и TaskRepoFake проходят все сценарии', async () => {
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
  for (const [name, real, expected] of versionMutants) {
    it(`ловит: ${name} — ${expected.join(', ')}`, async () => {
      const contract = new RepoContract(mutantKit(real));
      expect((await failures(contract)).map(numberOf)).toEqual([...expected]);
    });
  }

  it('ловит М-12: выборка настоящего репозитория с неверным фильтром', async () => {
    const contract = new RepoContract(
      kit({ real: (p) => new OwnerQueryKeepsArchived(p), fake: undefined }),
    );
    expect(await failures(contract)).toEqual([
      'С-7 findActiveByOwner — настоящий',
    ]);
  });

  it('ловит М-13: выборка фейка с неверным предикатом', async () => {
    const contract = new RepoContract(
      kit({ fake: () => new FakeOwnerQueryWrongPredicate() }),
    );
    expect(await failures(contract)).toEqual(['С-7 findActiveByOwner — фейк']);
  });

  it('каждый базовый сценарий (не выборка) роняется хотя бы одним мутантом', () => {
    const base = new RepoContract(mutantKit((p) => new TaskJsonRepo(p)))
      .scenarios()
      .map((s) => numberOf(s.name));
    const caught = new Set(
      versionMutants.flatMap(([, , expected]) => expected),
    );
    expect(base.filter((n) => !caught.has(n))).toEqual([]);
  });
});

describe('RepoContract — sample снимком (агрегат без create, D-136)', () => {
  const stateKit = (
    overrides: Partial<RepoContractKit<TaskAr, TaskState, TaskRepo>> = {},
  ) => kit({ sample: (uuid) => row(uuid, 'open'), ...overrides });

  it('снимок вместо агрегата — эталон проходит все сценарии', async () => {
    expect(await failures(new RepoContract(stateKit()))).toEqual([]);
  });

  it('снимок вместо агрегата — мутанты ловятся теми же сценариями', async () => {
    for (const [, real, expected] of versionMutants) {
      const contract = new RepoContract(
        stateKit({ real, fake: undefined, queries: undefined }),
      );
      expect((await failures(contract)).map(numberOf)).toEqual([...expected]);
    }
  });

  it('restore теряет метку нового — исключение с подсказкой «sample — агрегатом»', async () => {
    const contract = new RepoContract(
      stateKit({ restore: (s) => TaskAr.restore(v.parse(TaskState, s)) }),
    );
    const first = contract.scenarios()[0];
    using dir = TempDir.create('repo-contract-');
    await expect(first?.run(dir) ?? Promise.resolve()).rejects.toThrow(
      'sample — агрегатом',
    );
  });
});

const storeOn = (path: string) =>
  new SqliteStore({ path, modules: [TodoModuleDef], clock: () => T0 });

/** Запись поверх любой, без сверки версии и занятого uuid. */
const overwrite =
  (ar: TaskAr): SqliteWrite =>
  (db) => {
    db.query(
      'INSERT OR REPLACE INTO task (uuid, version, owner, assignee, state) VALUES (?, ?, ?, ?, ?)',
    ).run(
      ar.uuid,
      ar.version,
      ar.ownerId,
      ar.assigneeId ?? null,
      JSON.stringify(ar.snapshot()),
    );
  };

/** Б-1: запись без сверки версии. */
class BaseWithoutCheck extends TaskSqliteRepo {
  override writeOf(ar: TaskAr) {
    return overwrite(ar);
  }
}

/** Б-2: новый агрегат пишется поверх занятого uuid. */
class BaseNewOverwrites extends TaskSqliteRepo {
  override writeOf(ar: TaskAr) {
    return ar.storedVersion === undefined ? overwrite(ar) : super.writeOf(ar);
  }
}

/** Б-3: при записи меняется поле. */
class BaseLosesField extends TaskSqliteRepo {
  protected override encode(state: TaskState) {
    return JSON.stringify({ ...state, title: 'Чужое' });
  }
}

/** Б-4: `findById` игнорирует uuid. */
class BaseIgnoresUuid extends TaskSqliteRepo {
  override async findById(_uuid: string) {
    return (await this.found(''))[0];
  }
}

/** Б-5: `findById` глотает ошибку разбора. */
class BaseSoftRead extends TaskSqliteRepo {
  override async findById(uuid: string) {
    return super.findById(uuid).catch(() => undefined);
  }
}

/** Б-6: `findActiveByOwner` не отфильтровывает архивные. */
class BaseQueryKeepsArchived extends TaskSqliteRepo {
  override async findActiveByOwner(ownerId: string) {
    return this.found('WHERE owner = ? ORDER BY rowid', ownerId);
  }
}

/** Б-7: запись меняет и соседние записи. */
class BaseTouchesNeighbours extends TaskSqliteRepo {
  override writeOf(ar: TaskAr): SqliteWrite {
    const write = super.writeOf(ar);
    return (db) => {
      write(db);
      db.query(
        "UPDATE task SET state = json_set(state, '$.title', 'Чужое') WHERE uuid <> ?",
      ).run(ar.uuid);
    };
  }
}

/** Б-8: `findById` разбирает все записи, а не одну. */
class BaseReadsAll extends TaskSqliteRepo {
  override async findById(uuid: string) {
    return (await this.found('')).find((task) => task.uuid === uuid);
  }
}

/** Б-9: пока в таблице лежит битая запись, остальные молча не пишутся. */
class BaseStopsOnBroken extends TaskSqliteRepo {
  override writeOf(ar: TaskAr): SqliteWrite {
    const write = super.writeOf(ar);
    return (db) => {
      const broken = db
        .query("SELECT 1 FROM task WHERE uuid = 'not-a-uuid'")
        .get();
      if (broken === null) write(db);
    };
  }
}

const baseMutants: readonly [
  string,
  (path: string) => TaskRepo,
  readonly string[],
][] = [
  [
    'Б-1: без сверки версии',
    (p) => new BaseWithoutCheck(storeOn(p)),
    ['С-2', 'С-3', 'С-5'],
  ],
  [
    'Б-2: новый поверх занятого uuid',
    (p) => new BaseNewOverwrites(storeOn(p)),
    ['С-2'],
  ],
  [
    'Б-3: потеря поля',
    (p) => new BaseLosesField(storeOn(p)),
    ['С-1', 'С-4', 'С-6'],
  ],
  [
    'Б-4: findById не по uuid',
    (p) => new BaseIgnoresUuid(storeOn(p)),
    ['С-1', 'С-4', 'С-6'],
  ],
  ['Б-5: мягкий разбор', (p) => new BaseSoftRead(storeOn(p)), ['С-6']],
  [
    'Б-7: запись меняет соседние',
    (p) => new BaseTouchesNeighbours(storeOn(p)),
    ['С-4', 'С-6'],
  ],
  [
    'Б-8: findById разбирает все записи',
    (p) => new BaseReadsAll(storeOn(p)),
    ['С-6'],
  ],
  [
    'Б-9: при битой записи новая не пишется',
    (p) => new BaseStopsOnBroken(storeOn(p)),
    ['С-6'],
  ],
];

describe('RepoContract — репозиторий в базе модуля', () => {
  const real = (path: string) => new TaskSqliteRepo(storeOn(path));

  it('TaskSqliteRepo и TaskRepoFake проходят все сценарии с теми же именами', async () => {
    const contract = new RepoContract(kit({ real }));
    expect(await failures(contract)).toEqual([]);
    expect(contract.scenarios().map((s) => s.name)).toEqual(
      new RepoContract(kit()).scenarios().map((s) => s.name),
    );
  });

  it('снимок вместо агрегата — эталон проходит все сценарии', async () => {
    const contract = new RepoContract(
      kit({ real, sample: (uuid) => row(uuid, 'open') }),
    );
    expect(await failures(contract)).toEqual([]);
  });

  for (const [name, mutant, expected] of baseMutants) {
    it(`ловит: ${name} — ${expected.join(', ')}`, async () => {
      const contract = new RepoContract(mutantKit(mutant));
      expect((await failures(contract)).map(numberOf)).toEqual([...expected]);
    });
  }

  it('ловит Б-6: неверная выборка', async () => {
    const contract = new RepoContract(
      kit({
        real: (p) => new BaseQueryKeepsArchived(storeOn(p)),
        fake: undefined,
      }),
    );
    expect(await failures(contract)).toEqual([
      'С-7 findActiveByOwner — настоящий',
    ]);
  });

  it('каждый базовый сценарий роняется хотя бы одним мутантом базы', () => {
    const base = new RepoContract(mutantKit(real))
      .scenarios()
      .map((s) => numberOf(s.name));
    const caught = new Set(baseMutants.flatMap(([, , expected]) => expected));
    expect(base.filter((n) => !caught.has(n))).toEqual([]);
  });
});

/** JSON-репозиторий с полем `store` — одного его для базы мало. */
class JsonWithStore extends TaskJsonRepo {
  readonly store = 'своё';
}

/** JSON-репозиторий с методом `writeOf` — то же. */
class JsonWithWriteOf extends TaskJsonRepo {
  writeOf() {}
}

describe('RepoContract — раскладка: база только при store и writeOf', () => {
  for (const [name, real] of [
    ['store', (p: string) => new JsonWithStore(p)],
    ['writeOf', (p: string) => new JsonWithWriteOf(p)],
  ] as const) {
    it(`только ${name} — массив в JsonFile`, async () => {
      expect(await failures(new RepoContract(kit({ real })))).toEqual([]);
    });
  }
});
