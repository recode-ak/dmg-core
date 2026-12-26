import { Database, SQLiteError } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { asNewState } from '#core/domain/aggregate/aggregate';
import { expectErr, expectOk } from '#core/testing/expect-result';
import { useTempDir } from '#core/testing/temp-dir';
import { FEED_RETENTION_MS } from '../feed/limits';
import { VersionConflict } from '../uow/repository';
import { SqliteRepository } from './sqlite-repository';
import {
  AT,
  DOC_SCHEMA,
  DocAr,
  DocArDef,
  DocModuleDef,
  DocRepo,
  type DocState,
  docStore,
  JobRunArDef,
  moduleWith,
  OrderArDef,
  Plain,
  PlainRepo,
  plain,
  plainSchema,
  ShapeAr,
  ShapeRepo,
  U,
  unitOfWork,
} from './sqlite-repository.test-kit';
import { SqliteStore } from './sqlite-store';
import { rows } from './sqlite-store.test-kit';

const [A, B] = U;
const FILE = 'shop.db';

const docs = (path: string) =>
  rows<{ uuid: string; version: number; tag: string }>(
    path,
    'SELECT uuid, version, tag FROM doc ORDER BY uuid',
  );
const log = (path: string) =>
  rows<{ uuid: string; version: number }>(
    path,
    'SELECT uuid, version FROM doc_log ORDER BY rowid',
  );
const eventCount = (path: string) =>
  rows<{ n: number }>(path, 'SELECT count(*) AS n FROM dmg_event')[0]?.n ?? 0;

describe('SqliteRepository — фиксация операции', () => {
  const dir = useTempDir('sqlite-repository-');
  const file = () => dir().file('data', FILE);
  const open = () => new DocRepo(docStore(file()));
  const seed = async (repo: DocRepo, ...ars: DocAr[]) =>
    repo.store.commit(
      ars.map((ar) => repo.writeOf(ar)),
      [],
    );
  const load = async (repo: DocRepo, uuid: string) => {
    const ar = await repo.findById(uuid);
    if (!ar) throw new Error(`нет записи ${uuid}`);
    return ar;
  };

  test('файл занят на COMMIT — запись исполнилась снова, итог один', async () => {
    let ran = 0;
    class Counted extends DocRepo {
      override writeOf(ar: DocAr) {
        const write = super.writeOf(ar);
        return (db: Database) => {
          ran++;
          return write(db);
        };
      }
    }
    const repo = new Counted(docStore(file()));
    await seed(repo, DocAr.create(A, 'раз'));
    ran = 0;
    // Читающий держит SHARED: замок на запись берётся, а COMMIT занят.
    const reader = new Database(file());
    reader.run('BEGIN');
    reader.query('SELECT * FROM doc').all();
    setTimeout(() => {
      reader.run('COMMIT');
      reader.close();
    }, 100);
    await seed(repo, DocAr.create(B, 'два'));
    expect(ran).toBeGreaterThan(1);
    expect(docs(file()).map((r) => r.uuid)).toEqual([A, B]);
    expect(log(file())).toHaveLength(2);
  });

  test('два агрегата и событие — Ok, всё в файле; вторая устарела — не записано ничего', async () => {
    const repo = open();
    await seed(repo, DocAr.create(A, 'раз'), DocAr.create(B, 'два'));
    const first = await load(repo, A);
    const second = await load(repo, B);
    first.write('новый');
    second.write('тоже');
    const uow = unitOfWork();
    uow.register(first, repo);
    uow.register(second, repo);
    expectOk(await uow.commit());
    expect((await load(open(), A)).text).toBe('новый');
    expect((await load(open(), B)).text).toBe('тоже');
    expect(eventCount(file())).toBe(2);

    const stale = await load(repo, B);
    const fresh = await load(repo, A);
    const rival = await load(repo, B);
    rival.write('опередил');
    await seed(repo, rival);
    const before = [docs(file()), log(file())];
    fresh.write('не ляжет');
    stale.write('и это');
    const losing = unitOfWork();
    losing.register(fresh, repo);
    losing.register(stale, repo);
    expectErr(await losing.commit(), 'VERSION_CONFLICT');
    expect([docs(file()), log(file())]).toEqual(before);
    expect(eventCount(file())).toBe(2);
  });

  test('обёртка без store пишет через save — отказ, в файле ничего', async () => {
    const repo = open();
    const ar = DocAr.create(A, 'раз');
    const uow = unitOfWork();
    uow.register(ar, {
      aggregate: repo.aggregate,
      save: (x: DocAr) => repo.save(x),
    });
    await expect(uow.commit()).rejects.toThrow(
      'SqliteRepository: doc пишет только UoW; в посеве и тестах — store.commit([repo.writeOf(ar)], [])',
    );
    expect(existsSync(file())).toBe(false);
  });

  test('writeOf берёт снимок сразу: изменённый после него агрегат лёг прежним', async () => {
    const repo = open();
    await seed(repo, DocAr.create(A, 'раз'));
    const ar = await load(repo, A);
    ar.write('два');
    const write = repo.writeOf(ar);
    ar.write('три');
    await repo.store.commit([write], []);
    expect((await load(open(), A)).text).toBe('два');
    expect(docs(file())[0]?.version).toBe(1);
  });
});

describe('SqliteRepository — таблицы', () => {
  const dir = useTempDir('sqlite-repository-tables-');
  const file = () => dir().file('data', FILE);

  test('репозиторий над уже открытой базой: чтение пусто, запись проходит', async () => {
    const store = docStore(file());
    const orders = new PlainRepo(OrderArDef, store);
    await store.commit([orders.writeOf(Plain.of(OrderArDef, A))], []);
    const repo = new DocRepo(store);
    expect(await repo.findById(B)).toBeUndefined();
    await store.commit([repo.writeOf(DocAr.create(B, 'два'))], []);
    expect((await repo.findById(B))?.text).toBe('два');
  });

  test('первая фиксация откатилась — следующая проходит', async () => {
    const store = docStore(file());
    const repo = new DocRepo(store);
    const failing = () => {
      throw new Error('сбой');
    };
    await expect(
      store.commit([repo.writeOf(DocAr.create(A, 'раз')), failing], []),
    ).rejects.toThrow('сбой');
    await store.commit([repo.writeOf(DocAr.create(A, 'раз'))], []);
    expect((await repo.findById(A))?.text).toBe('раз');
  });

  test('таблицы есть, чужая запись держит файл — чтение не ждёт', async () => {
    const first = new DocRepo(docStore(file()));
    await first.store.commit([first.writeOf(DocAr.create(A, 'раз'))], []);
    const writer = new Database(file());
    writer.run('BEGIN IMMEDIATE');
    try {
      const found = await new DocRepo(docStore(file())).findById(A);
      expect(found?.text).toBe('раз');
    } finally {
      writer.run('COMMIT');
      writer.close();
    }
  });

  test('файла нет — чтения пусты, checkRecords — 0, файл и каталог не появились', async () => {
    const repo = new DocRepo(docStore(file()));
    expect(await repo.findById(A)).toBeUndefined();
    expect(await repo.where('')).toEqual([]);
    expect(await repo.checkRecords()).toBe(0);
    expect(existsSync(dir().file('data'))).toBe(false);
  });
});

describe('SqliteRepository — версии и столбцы', () => {
  const dir = useTempDir('sqlite-repository-columns-');
  const file = () => dir().file(FILE);
  const open = () => new DocRepo(docStore(file()));
  const commit = (repo: DocRepo, ar: DocAr) =>
    repo.store.commit([repo.writeOf(ar)], []);

  test('два экземпляра одной версии — проходит один', async () => {
    const repo = open();
    await commit(repo, DocAr.create(A, 'раз'));
    const [first, second] = [await repo.findById(A), await repo.findById(A)];
    first?.write('первый');
    second?.write('второй');
    await commit(repo, first as DocAr);
    await expect(commit(repo, second as DocAr)).rejects.toBeInstanceOf(
      VersionConflict,
    );
    expect((await repo.findById(A))?.text).toBe('первый');
  });

  test('NOT NULL в столбце — исключение SQLite, а не VersionConflict', async () => {
    const failing = commit(open(), DocAr.create(A, 'раз', { tag: null }));
    await expect(failing).rejects.toBeInstanceOf(SQLiteError);
    await expect(failing).rejects.toThrow('NOT NULL');
  });

  test('занят другой уникальный столбец — VersionConflict', async () => {
    const repo = open();
    await commit(repo, DocAr.create(A, 'раз', { slug: 'адрес' }));
    await expect(
      commit(repo, DocAr.create(B, 'два', { slug: 'адрес' })),
    ).rejects.toBeInstanceOf(VersionConflict);
    expect(docs(file()).map((r) => r.uuid)).toEqual([A]);
  });

  test('правка заняла чужой уникальный столбец — VERSION_CONFLICT, прежнее цело', async () => {
    const repo = open();
    await commit(repo, DocAr.create(A, 'раз', { slug: 'a' }));
    await commit(repo, DocAr.create(B, 'два', { slug: 'b' }));
    const second = await repo.findById(B);
    if (!second) throw new Error('нет записи');
    second.write('три', 'a');
    const uow = unitOfWork();
    uow.register(second, repo);
    expectErr(await uow.commit(), 'VERSION_CONFLICT');
    expect((await repo.findById(B))?.text).toBe('два');
  });

  test('UNIQUE в соседней таблице — исключение SQLite, а не VersionConflict', async () => {
    class Beside extends DocRepo {
      protected override writeBeside(db: Database): void {
        db.run('CREATE UNIQUE INDEX IF NOT EXISTS one ON doc_log (version)');
        db.run('INSERT INTO doc_log VALUES (?, 7), (?, 7)', [A, B]);
      }
    }
    const failing = commit(
      new Beside(docStore(file())),
      DocAr.create(A, 'раз'),
    );
    await expect(failing).rejects.toBeInstanceOf(SQLiteError);
  });
});

/** Состояние в файле сжато. */
class PackedRepo extends DocRepo {
  protected override encode(state: DocState) {
    return Bun.zstdCompressSync(JSON.stringify(state));
  }

  protected override decode(stored: unknown): unknown {
    return JSON.parse(
      Bun.zstdDecompressSync(stored as Uint8Array<ArrayBuffer>).toString(),
    );
  }
}

const inFile = (path: string, word: string) =>
  readFileSync(path).includes(word);

describe('SqliteRepository — что лежит в файле', () => {
  const dir = useTempDir('sqlite-repository-bytes-');
  const file = () => dir().file(FILE);

  test('encode/decode со сжатием: слов в байтах файла нет, чтение верное', async () => {
    const repo = new PackedRepo(docStore(file()));
    const text = 'Иванова Мария '.repeat(40);
    await repo.store.commit([repo.writeOf(DocAr.create(A, text))], []);
    expect(inFile(file(), 'Иванова')).toBe(false);
    expect((await repo.findById(A))?.text).toBe(text);
    expect(await repo.checkRecords()).toBe(1);
  });

  test('стёртого поля в файле нет', async () => {
    const repo = new DocRepo(docStore(file()));
    await repo.store.commit(
      [repo.writeOf(DocAr.create(A, 'раз', { slug: 'ivanova-maria' }))],
      [],
    );
    expect(inFile(file(), 'ivanova-maria')).toBe(true);
    const ar = (await repo.findById(A)) as DocAr;
    ar.write('два');
    await repo.store.commit([repo.writeOf(ar)], []);
    expect(inFile(file(), 'ivanova-maria')).toBe(false);
  });
});

describe('SqliteRepository — не прочесть', () => {
  const dir = useTempDir('sqlite-repository-broken-');
  const file = () => dir().file(FILE);

  /** Правка записи мимо репозитория. */
  const spoil = (sql: string, ...params: string[]) => {
    const db = new Database(file());
    db.query(sql).run(...params);
    db.close();
  };

  const state = (uuid: string, fields: object) =>
    JSON.stringify({
      uuid,
      createdAt: AT,
      updatedAt: AT,
      version: 0,
      text: 'Иванова',
      tag: null,
      ...fields,
    });

  test.each([
    ['повреждена', '{Иванова', 'запись повреждена'],
    ['не по схеме', state(A, { text: 5 }), 'не по схеме — text'],
    [
      'незнакомое поле',
      state(A, { Петрова: 1 }),
      'не по схеме — незнакомое поле',
    ],
    ['не объект', '"Иванова"', 'не по схеме — незнакомое поле'],
  ])(
    'запись %s — отказ без слов записи, соседняя читается, фиксация проходит',
    async (_, stored, reason) => {
      const repo = new DocRepo(docStore(file()));
      await repo.store.commit(
        [
          repo.writeOf(DocAr.create(A, 'раз')),
          repo.writeOf(DocAr.create(B, 'два')),
        ],
        [],
      );
      spoil('UPDATE doc SET state = ? WHERE uuid = ?', stored, A);
      const text = `Документ ${A} — не прочесть: ${reason}`;
      for (const read of [
        () => repo.findById(A),
        () => repo.where(''),
        () => repo.checkRecords(),
      ]) {
        const error = await read().then(
          () => undefined,
          (e: Error) => e,
        );
        expect(error?.message).toBe(text);
        expect(error?.cause).toBeUndefined();
      }
      expect((await repo.findById(B))?.text).toBe('два');
      const next = (await repo.findById(B)) as DocAr;
      next.write('три');
      await repo.store.commit([repo.writeOf(next)], []);
      expect((await repo.findById(B))?.text).toBe('три');
    },
  );

  test('restore бросил — отказ называет запись и имя ошибки, но не её слова', async () => {
    class Strict extends SqliteRepository<typeof DocArDef, DocAr> {
      constructor() {
        super(DocArDef, docStore(file()), DOC_SCHEMA, ({ text }) => {
          throw new RangeError(`нет такого: ${text}`);
        });
      }

      protected columns(ar: DocAr) {
        return { tag: ar.tag };
      }
    }
    const repo = new Strict();
    await repo.store.commit([repo.writeOf(DocAr.create(A, 'Иванова'))], []);
    await expect(repo.findById(A)).rejects.toThrow(
      new Error(`Документ ${A} — не прочесть: не восстановить (RangeError)`),
    );
  });

  test('состояние вариантами: поля называются по всем вариантам', async () => {
    const repo = new ShapeRepo(docStore(file()));
    const round = {
      uuid: A,
      createdAt: AT,
      updatedAt: AT,
      version: 0,
      kind: 'round' as const,
      radius: 1,
    };
    await repo.store.commit(
      [repo.writeOf(ShapeAr.restore(asNewState(round)))],
      [],
    );
    // `createdAt` есть в обоих вариантах, называется один раз.
    for (const field of ['radius', 'createdAt']) {
      spoil(
        'UPDATE shape SET state = ? WHERE uuid = ?',
        JSON.stringify({ ...round, [field]: 'Иванова' }),
        A,
      );
      await expect(repo.findById(A)).rejects.toThrow(
        new RegExp(`^Фигура ${A} — не прочесть: не по схеме — ${field}$`),
      );
    }
  });

  test('checkRecords — сколько записей', async () => {
    const repo = new DocRepo(docStore(file()));
    await repo.store.commit(
      [
        repo.writeOf(DocAr.create(A, 'раз')),
        repo.writeOf(DocAr.create(B, 'два')),
      ],
      [],
    );
    expect(await repo.checkRecords()).toBe(2);
  });
});

describe('SqliteRepository — объявление', () => {
  const dir = useTempDir('sqlite-repository-declaration-');
  const file = () => dir().file(FILE);

  test.each([
    ['order', OrderArDef],
    ['job-run', JobRunArDef],
  ] as const)('таблица с именем %s — пишется и читается', async (name, def) => {
    const repo = new PlainRepo(def, docStore(file()));
    await repo.store.commit([repo.writeOf(Plain.of(def, A))], []);
    expect((await repo.findById(A))?.uuid).toBe(A);
    expect(rows(file(), `SELECT uuid FROM "${name}"`)).toHaveLength(1);
  });

  test('столбец с именем-словом SQL — пишется и правится', async () => {
    class Grouped extends PlainRepo<typeof OrderArDef> {
      protected override columns() {
        return { group: 'г' };
      }
    }
    const repo = new Grouped(
      OrderArDef,
      docStore(file()),
      'CREATE TABLE IF NOT EXISTS "order" (uuid TEXT PRIMARY KEY, version INTEGER, state TEXT, "group" TEXT)',
    );
    const added = Plain.of(OrderArDef, A);
    await repo.store.commit([repo.writeOf(added)], []);
    added.markStored();
    await repo.store.commit([repo.writeOf(added)], []);
    expect(
      rows<{ group: string }>(file(), 'SELECT "group" FROM "order"'),
    ).toEqual([{ group: 'г' }]);
  });

  test.each(['dmg_event', 'DMG_Extra'])(
    'агрегат %s в модулях базы — отказ конструктора',
    (name) => {
      expect(
        () =>
          new SqliteStore({
            path: file(),
            modules: [moduleWith('own', [plain(name)])],
            clock: () => AT,
          }),
      ).toThrow(`SqliteStore: агрегат ${name}: приставка dmg_ — у таблиц базы`);
    },
  );

  test('агрегат репозитория не из модулей базы (по ссылке) — отказ', () => {
    expect(() => new PlainRepo(plain('order'), docStore(file()))).toThrow(
      'SqliteRepository: агрегат order — не из модулей базы',
    );
  });

  test('таблица уже объявлена другой схемой или другим Def — отказ; тем же — нет', () => {
    const other = plain('order');
    const store = new SqliteStore({
      path: file(),
      modules: [DocModuleDef, moduleWith('own', [other])],
      clock: () => AT,
    });
    new PlainRepo(OrderArDef, store);
    new PlainRepo(OrderArDef, store);
    const text = 'SqliteRepository: таблица order уже объявлена иначе';
    expect(
      () =>
        new PlainRepo(
          OrderArDef,
          store,
          `${plainSchema('order')} WITHOUT ROWID`,
        ),
    ).toThrow(text);
    expect(() => new PlainRepo(other, store)).toThrow(text);
  });

  test('имена, различные только регистром, — одна таблица: отказ', () => {
    const other = plain('Order');
    const store = new SqliteStore({
      path: file(),
      modules: [DocModuleDef, moduleWith('own', [other])],
      clock: () => AT,
    });
    new PlainRepo(OrderArDef, store);
    expect(() => new PlainRepo(other as never, store)).toThrow(
      'SqliteRepository: таблица Order уже объявлена иначе',
    );
  });

  test('schema без нужной таблицы — исключение SQLite', async () => {
    const repo = new DocRepo(docStore(file()), plainSchema('other'));
    await expect(
      repo.store.commit([repo.writeOf(DocAr.create(A, 'раз'))], []),
    ).rejects.toThrow('no such table: doc');
  });

  test('асинхронный writeBeside — отказ, записи нет', async () => {
    class Late extends DocRepo {
      protected override async writeBeside(): Promise<void> {}
    }
    const repo = new Late(docStore(file()));
    await expect(
      repo.store.commit([repo.writeOf(DocAr.create(A, 'раз'))], []),
    ).rejects.toThrow('SqliteStore: запись асинхронная');
    expect(await repo.findById(A)).toBeUndefined();
  });

  test("keep: 'forever' — eventsOf после срока отдаёт историю агрегата", async () => {
    let now = AT;
    const repo = new DocRepo(docStore(file(), () => now, 'forever'));
    const change = async (ar: DocAr, text: string) => {
      ar.write(text);
      const uow = unitOfWork();
      uow.register(ar, repo);
      expectOk(await uow.commit());
    };
    await change(DocAr.create(A, 'раз'), 'два');
    now += FEED_RETENTION_MS + 1;
    await change((await repo.findById(A)) as DocAr, 'три');
    const history = await repo.store.eventsOf(A);
    expect(history.map((e) => e.payload)).toEqual([
      { text: 'два' },
      { text: 'три' },
    ]);
  });
});
