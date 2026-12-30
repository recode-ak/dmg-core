import { Database } from 'bun:sqlite';
import { describe, expect, spyOn, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import * as v from 'valibot';
import { EventDef } from '#core/domain/events/event-def';
import { F } from '#core/kernel/fields/fields';
import { Trace } from '#core/kernel/trace/trace';
import { expectErr, expectOk } from '#core/testing/index';
import { TempDir, useTempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import type { FeedRoutes, Outgoing } from '../feed/feed.types';
import { FEED_RETENTION_MS } from '../feed/limits';
import { route } from '../feed/route';
import {
  type ModuleStore,
  type StoredRepository,
  VersionConflict,
} from '../uow/repository';
import { type Committable, UnitOfWork } from '../uow/unit-of-work';
import { EXPIRE_SQL, SqliteStore, type SqliteWrite } from './sqlite-store';
import {
  AT,
  ContractEvents,
  ContractModuleDef,
  envelope,
  event,
  eventIds,
  moduleOf,
  put,
  RecArDef,
  RecEvents,
  records,
  rows,
  SecretModuleDef,
  ShopModuleDef,
} from './sqlite-store.test-kit';

const FILE = 'shop.db';
const A = testUuid(101);
const B = testUuid(102);

/** Чужая запись держит файл; отпускание — возвращённой функцией. */
function occupy(path: string): () => void {
  const db = new Database(path, { create: true });
  db.run('BEGIN EXCLUSIVE');
  return () => {
    db.run('COMMIT');
    db.close();
  };
}

describe('SqliteStore — фиксация', () => {
  const dir = useTempDir('sqlite-store-');
  const file = () => dir().file('data', FILE);
  const open = () =>
    new SqliteStore({
      path: file(),
      modules: [ShopModuleDef],
      clock: () => AT,
    });

  test('записи и события одной фиксации лежат в файле; второй экземпляр читает', async () => {
    const events = [envelope(12), envelope(11)];
    await open().commit([put(A, undefined, 0), put(B, undefined, 0)], events);
    expect(records(file())).toEqual([
      { uuid: A, version: 0 },
      { uuid: B, version: 0 },
    ]);
    expect(eventIds(file())).toEqual([testUuid(12), testUuid(11)]);
    expect(await open().eventsOf(testUuid(1))).toEqual(events);
  });

  test.each([
    ['VersionConflict', new VersionConflict(RecArDef, B)],
    ['прочее исключение', new Error('диск')],
  ])(
    'вторая запись бросила (%s) — ничего не записано, следующий commit проходит',
    async (_, thrown) => {
      const store = open();
      await store.commit([put(A, undefined, 0)], [envelope(10)]);
      const failing = store.commit(
        [
          put(A, 0, 1),
          () => {
            throw thrown;
          },
        ],
        [envelope(11)],
      );
      await expect(failing).rejects.toBe(thrown);
      expect(records(file())).toEqual([{ uuid: A, version: 0 }]);
      expect(eventIds(file())).toEqual([testUuid(10)]);
      await store.commit([put(A, 0, 1)], [envelope(12)]);
      expect(records(file())).toEqual([{ uuid: A, version: 1 }]);
      expect(eventIds(file())).toEqual([testUuid(10), testUuid(12)]);
    },
  );

  test('повтор eventId — отказ, записи той фиксации нет', async () => {
    const store = open();
    await store.commit([put(A, undefined, 0)], [envelope(10)]);
    await expect(store.commit([put(A, 0, 1)], [envelope(10)])).rejects.toThrow(
      'UNIQUE',
    );
    expect(records(file())).toEqual([{ uuid: A, version: 0 }]);
  });

  test('асинхронная запись — отказ: после await она шла бы мимо транзакции', async () => {
    const late: SqliteWrite = async () => {};
    await expect(
      open().commit([put(A, undefined, 1), late], [envelope(1)]),
    ).rejects.toThrow('SqliteStore: запись асинхронная');
    expect(records(file())).toEqual([]);
    expect(eventIds(file())).toEqual([]);
  });

  test('чужое событие — исключение, записи не исполнялись', async () => {
    let ran = false;
    const stranger = envelope(10, 'задача', 'other.rec.changed');
    await expect(
      open().commit(
        [
          () => {
            ran = true;
          },
        ],
        [stranger],
      ),
    ).rejects.toThrow(
      'SqliteStore: событие other.rec.changed — не из модулей базы',
    );
    expect(ran).toBe(false);
    expect(existsSync(file())).toBe(false);
  });

  test('конверт не сериализуется — исключение без значений полей, записи не исполнялись', async () => {
    let ran = false;
    const broken = envelope(10, 'Иванова');
    Object.assign(broken.payload as object, { total: 1n });
    const failing = open().commit(
      [
        () => {
          ran = true;
        },
      ],
      [envelope(11), broken],
    );
    await expect(failing).rejects.toThrow(
      `SqliteStore: событие shop.rec.changed ${testUuid(10)}: конверт не сериализуется (TypeError)`,
    );
    await failing.catch((error: unknown) =>
      expect(String(error)).not.toContain('Иванова'),
    );
    expect(ran).toBe(false);
    expect(existsSync(file())).toBe(false);
  });

  test('пустой commit — файла и каталога нет', async () => {
    await open().commit([], []);
    expect(existsSync(dir().file('data'))).toBe(false);
  });

  test('записи без событий и события без записей — каждое пишется', async () => {
    const store = open();
    await store.commit([put(A, undefined, 0)], []);
    await store.commit([], [envelope(10)]);
    expect(records(file())).toEqual([{ uuid: A, version: 0 }]);
    expect(eventIds(file())).toEqual([testUuid(10)]);
  });
});

/** `changed` — читателям, `closed` — названному в тексте; `noted` — внутреннее. */
const OUTGOING: FeedRoutes = {
  modules: [ContractModuleDef],
  routes: [
    route(ContractEvents.changed, 'all'),
    route(ContractEvents.closed, ({ payload }) => ({ app: payload.text })),
  ],
};

const statuses = (path: string) =>
  rows<{ id: string; status: string; reason: string | null }>(
    path,
    'SELECT event_id AS id, status, reason FROM dmg_event ORDER BY seq',
  ).map(({ id, status, reason }) => [id, status, reason]);

const pendingIds = async (store: SqliteStore, limit = 100) =>
  (await store.pending(limit)).map((e) => e.eventId);

describe('SqliteStore — отправка', () => {
  const dir = useTempDir('sqlite-store-outgoing-');
  const file = () => dir().file(FILE);
  const now = AT;
  const open = (outgoing?: FeedRoutes) =>
    new SqliteStore({
      path: file(),
      modules: [ShopModuleDef],
      clock: () => now,
      outgoing,
    });
  const E1 = testUuid(1);
  const E2 = testUuid(2);
  const E3 = testUuid(3);
  const note = (n: number) => envelope(n, 'заметка', RecEvents.noted.name);

  test('без outgoing всё сразу own; включили — прежние остались own', async () => {
    await open().commit([], [envelope(1), note(2)]);
    await open(OUTGOING).commit([], [envelope(3)]);
    expect(statuses(file())).toEqual([
      [E1, 'own', null],
      [E2, 'own', null],
      [E3, 'new', null],
    ]);
  });

  test('new — у события с маршрутом, own — у прочих; функция маршрута не зовётся', async () => {
    let called = 0;
    const store = open({
      modules: [ContractModuleDef],
      routes: [
        route(ContractEvents.changed, 'all'),
        route(ContractEvents.closed, () => {
          called += 1;
          return null;
        }),
      ],
    });
    await store.commit(
      [],
      [envelope(1), envelope(2, 'школа', RecEvents.closed.name), note(3)],
    );
    expect(statuses(file()).map(([, status]) => status)).toEqual([
      'new',
      'new',
      'own',
    ]);
    expect(called).toBe(0);
  });

  test('pending — по номеру и не больше limit', async () => {
    const store = open(OUTGOING);
    const events = [envelope(3), envelope(1), envelope(2)];
    await store.commit([], events);
    expect(await store.pending(2)).toEqual(events.slice(0, 2));
    expect(await pendingIds(store)).toEqual([E3, E1, E2]);
  });

  test.each(['sent', 'own', 'refused'] as const)(
    'mark %s убирает из pending; повторная отметка первую не меняет',
    async (status) => {
      const store = open(OUTGOING);
      await store.commit([], [envelope(1), envelope(2)]);
      await store.mark([{ eventId: E1, status, reason: 'первая' }]);
      expect(await pendingIds(store)).toEqual([E2]);
      await store.mark([
        { eventId: E1, status: 'refused', reason: 'вторая' },
        { eventId: testUuid(99), status: 'sent' },
      ]);
      expect(statuses(file())).toEqual([
        [E1, status, 'первая'],
        [E2, 'new', null],
      ]);
    },
  );

  test('state: сколько ждёт и отказано; oldest — occurredAt первого по номеру', async () => {
    const store = open(OUTGOING);
    expect(await store.state()).toEqual({ new: 0, refused: 0 });
    await store.commit(
      [],
      [
        envelope(1, 'а', RecEvents.changed.name, 1, AT + 5),
        envelope(2, 'б', RecEvents.changed.name, 1, AT + 1),
        envelope(3, 'в', RecEvents.changed.name, 1, AT + 9),
      ],
    );
    expect(await store.state()).toEqual({
      new: 3,
      refused: 0,
      oldest: AT + 5,
    });
    await store.mark([{ eventId: E1, status: 'refused' }]);
    expect(await store.state()).toEqual({
      new: 2,
      refused: 1,
      oldest: AT + 1,
    });
    await store.mark([
      { eventId: E2, status: 'sent' },
      { eventId: E3, status: 'own' },
    ]);
    expect(await store.state()).toEqual({ new: 0, refused: 1 });
  });

  test('resend(id) — отказанное снова ждёт на прежнем месте, причина стёрта', async () => {
    const store = open(OUTGOING);
    await store.commit([], [envelope(1), envelope(2), envelope(3)]);
    await store.mark([
      { eventId: E1, status: 'refused', reason: 'не принято' },
      { eventId: E2, status: 'sent' },
    ]);
    expect(await store.resend(E2)).toBe(0);
    expect(await store.resend(testUuid(99))).toBe(0);
    expect(await store.resend(E1)).toBe(1);
    expect(await pendingIds(store)).toEqual([E1, E3]);
    expect(statuses(file())[0]).toEqual([E1, 'new', null]);
  });

  test('resend() — все отказанные, прочие не трогает', async () => {
    const store = open(OUTGOING);
    await store.commit([], [envelope(1), envelope(2), envelope(3)]);
    await store.mark([
      { eventId: E1, status: 'refused' },
      { eventId: E2, status: 'sent' },
      { eventId: E3, status: 'refused' },
    ]);
    expect(await store.resend()).toBe(2);
    expect(await pendingIds(store)).toEqual([E1, E3]);
    expect(await store.resend()).toBe(0);
  });
});

describe('SqliteStore — срок', () => {
  const dir = useTempDir('sqlite-store-retention-');
  const file = () => dir().file(FILE);
  let now = AT;
  const open = (keep?: 'forever') => {
    now = AT;
    return new SqliteStore({
      path: file(),
      modules: [ShopModuleDef],
      clock: () => now,
      outgoing: OUTGOING,
      keep,
    });
  };
  const E1 = testUuid(1);
  const E2 = testUuid(2);
  const E3 = testUuid(3);
  const E4 = testUuid(4);
  const E5 = testUuid(5);
  const note = (n: number, text = 'заметка') =>
    envelope(n, text, RecEvents.noted.name);
  const DAY = 24 * 60 * 60 * 1000;

  test('own и sent старше срока стирает следующая запись; new и refused остаются', async () => {
    const store = open();
    await store.commit([], [note(1), envelope(2), envelope(3), envelope(4)]);
    await store.mark([
      { eventId: E2, status: 'sent' },
      { eventId: E3, status: 'refused' },
    ]);
    now = AT + FEED_RETENTION_MS;
    await store.commit([], [envelope(5)]);
    expect(eventIds(file())).toEqual([E1, E2, E3, E4, E5]);
    now += 1;
    await store.commit([], [note(6)]);
    expect(eventIds(file())).toEqual([E3, E4, E5, testUuid(6)]);
  });

  test('срок — от отметки, а не от события: старое, отмеченное недавно, остаётся', async () => {
    const store = open();
    await store.commit([], [envelope(1)]);
    now = AT + 40 * DAY;
    await store.mark([{ eventId: E1, status: 'sent' }]);
    now += DAY;
    await store.commit([], [envelope(2)]);
    expect(eventIds(file())).toEqual([E1, E2]);
    now = AT + 40 * DAY + FEED_RETENTION_MS + 1;
    await store.commit([], [envelope(3)]);
    expect(eventIds(file())).toEqual([E2, E3]);
  });

  test('слов стёртого события в файле нет', async () => {
    const store = open();
    const secret = (n: number) => `Иванова-${n}-`.repeat(40);
    await store.commit(
      [],
      [1, 2, 3].map((n) => note(n, secret(n))),
    );
    const bytes = () => readFileSync(file());
    expect(bytes().includes('Иванова-1-')).toBe(true);
    now += FEED_RETENTION_MS + 1;
    await store.commit([], [note(4, 'новое')]);
    for (const n of [1, 2, 3]) {
      expect(bytes().includes(`Иванова-${n}-`)).toBe(false);
    }
    expect(bytes().includes('новое')).toBe(true);
  });

  test('чистка идёт по индексу времени отметки', async () => {
    await open().commit([], [envelope(1)]);
    const db = new Database(file());
    const plan = db
      .query<{ detail: string }, [number]>(`EXPLAIN QUERY PLAN ${EXPIRE_SQL}`)
      .all(AT)
      .map((r) => r.detail);
    db.close();
    expect(plan.join('\n')).toContain(
      'USING INDEX dmg_event_done (status_at<?)',
    );
  });

  test("keep: 'forever' — после срока eventsOf отдаёт всё по порядку, чужого агрегата — нет", async () => {
    const store = open('forever');
    const other = envelope(2, 'чужое', RecEvents.noted.name, 2);
    await store.commit([], [note(3), other, envelope(1)]);
    await store.mark([{ eventId: E1, status: 'sent' }]);
    now += FEED_RETENTION_MS * 10;
    await store.commit([], [note(4)]);
    expect((await store.eventsOf(testUuid(1))).map((e) => e.eventId)).toEqual([
      E3,
      E1,
      E4,
    ]);
  });
});

describe('SqliteStore — неверное объявление', () => {
  const dir = useTempDir('sqlite-store-refuse-');
  const file = () => dir().file(FILE);
  type Spec = Partial<ConstructorParameters<typeof SqliteStore>[0]>;
  const open = (spec: Spec = {}) =>
    new SqliteStore({
      path: file(),
      modules: [ShopModuleDef],
      clock: () => AT,
      ...spec,
    });
  const Extra = EventDef.define('shop.rec', {
    changed: event(v.object({ text: F.string('текст') })),
    closed: event(v.object({ text: F.string('текст') })),
    lost: event(v.object({})),
  });
  const Hidden = EventDef.define('shop.rec', {
    noted: event(v.object({}), false),
  });
  const Secret = EventDef.define('shop.rec', {
    closed: event(v.object({ text: F.secret(v.string()) })),
  });
  const contract = (events: Record<string, EventDef>) =>
    moduleOf(events, true).module;
  const both = [
    route(ContractEvents.changed, 'all'),
    route(ContractEvents.closed, 'all'),
  ];

  test.each<[string, Spec, string]>([
    [
      'F.secret в событии модуля базы',
      { modules: [SecretModuleDef] },
      'событие shop.rec.changed: F.secret в базу не пишется',
    ],
    [
      'не external в outgoing.modules',
      { outgoing: { modules: [ShopModuleDef], routes: [] } },
      'модуль shop — не внешний контракт: нужен external: true',
    ],
    [
      'exposed без маршрута',
      {
        outgoing: {
          modules: [ContractModuleDef],
          routes: [route(ContractEvents.changed, 'all')],
        },
      },
      'событие shop.rec.closed — exposed без маршрута',
    ],
    [
      'два маршрута',
      {
        outgoing: {
          modules: [ContractModuleDef],
          routes: [...both, route(ContractEvents.changed, 'all')],
        },
      },
      'событие shop.rec.changed — два маршрута',
    ],
    [
      'событие не из outgoing.modules',
      {
        outgoing: {
          modules: [ContractModuleDef],
          routes: [...both, route(RecEvents.changed, 'all')],
        },
      },
      'событие shop.rec.changed не из modules',
    ],
    [
      'не exposed',
      {
        outgoing: {
          modules: [contract(Hidden)],
          routes: [route(Hidden.noted, 'all')],
        },
      },
      'событие shop.rec.noted — не exposed',
    ],
    [
      'F.secret в отдаваемом',
      {
        outgoing: {
          modules: [contract(Secret)],
          routes: [route(Secret.closed, 'all')],
        },
      },
      'событие shop.rec.closed: F.secret наружу не отдаётся',
    ],
    [
      'маршрут на событие не из модулей базы',
      {
        outgoing: {
          modules: [contract(Extra)],
          routes: [
            route(Extra.changed, 'all'),
            route(Extra.closed, 'all'),
            route(Extra.lost, 'all'),
          ],
        },
      },
      'событие shop.rec.lost — не из модулей базы',
    ],
  ])('конструктор отказывает: %s', (_, spec, text) => {
    expect(() => open(spec)).toThrow(`SqliteStore: ${text}`);
    expect(existsSync(file())).toBe(false);
  });

  /** Отказ повторяется на каждом вызове, файл не меняется. */
  async function expectRefused(store: SqliteStore, message: string) {
    const before = readFileSync(file());
    for (const call of [
      () => store.eventsOf(testUuid(1)),
      () => store.commit([put(B, undefined, 0)], [envelope(20)]),
      () => store.pending(1),
    ]) {
      await expect(call()).rejects.toThrow(message);
    }
    expect(readFileSync(file()).equals(before)).toBe(true);
  }

  test('отдававшая наружу, открыта без outgoing — отказ', async () => {
    await open({ outgoing: OUTGOING }).commit([], [envelope(1)]);
    await expectRefused(
      open(),
      `SqliteStore: ${file()} отдаёт события наружу, а открыта без outgoing; перестать отдавать — outgoing: { modules: [], routes: [] }`,
    );
  });

  test('outgoing без маршрутов база не помнит', async () => {
    await open({ outgoing: { modules: [], routes: [] } }).commit(
      [],
      [envelope(1)],
    );
    await open().commit([], [envelope(2)]);
    expect(eventIds(file())).toEqual([testUuid(1), testUuid(2)]);
  });

  test('пустой outgoing перестаёт отдавать: новое own, дальше открывается и без него', async () => {
    await open({ outgoing: OUTGOING }).commit([], [envelope(1)]);
    const stopped = open({ outgoing: { modules: [], routes: [] } });
    await stopped.commit([], [envelope(2)]);
    expect(statuses(file())).toEqual([
      [testUuid(1), 'new', null],
      [testUuid(2), 'own', null],
    ]);
    await open().commit([], [envelope(3)]);
    expect(eventIds(file())).toHaveLength(3);
  });

  test("хранившая вечно, открыта без keep — отказ; с keep: 'forever' открывается", async () => {
    await open({ keep: 'forever' }).commit([], [envelope(1)]);
    await expectRefused(
      open(),
      `SqliteStore: ${file()} хранит события вечно, а открыта без keep: 'forever'`,
    );
    await open({ keep: 'forever' }).commit([], [envelope(2)]);
    expect(eventIds(file())).toEqual([testUuid(1), testUuid(2)]);
  });

  test('outgoing и keep, включённые позже, база тоже запоминает', async () => {
    await open().commit([], [envelope(1)]);
    await open({ keep: 'forever' }).commit([], [envelope(2)]);
    await expect(open().pending(1)).rejects.toThrow('хранит события вечно');
    await open({ outgoing: OUTGOING, keep: 'forever' }).pending(1);
    await expect(open({ keep: 'forever' }).pending(1)).rejects.toThrow(
      'отдаёт события наружу',
    );
  });

  test('открытый раньше экземпляр: включили outgoing — следующая фиксация отказ, а не молчаливое own', async () => {
    const old = open();
    await old.commit([], [envelope(1)]);
    await open({ outgoing: OUTGOING }).commit([], [envelope(2)]);
    await expect(
      old.commit([put(A, undefined, 1)], [envelope(3)]),
    ).rejects.toThrow('отдаёт события наружу');
    expect(records(file())).toEqual([]);
    expect(eventIds(file())).toEqual([testUuid(1), testUuid(2)]);
  });

  test("открытый раньше экземпляр: включили keep: 'forever' — историю он не стирает", async () => {
    let now = AT;
    const clock = () => now;
    const old = open({ clock });
    await old.commit([], [envelope(1)]);
    await open({ clock, keep: 'forever' }).commit([], [envelope(2)]);
    now += FEED_RETENTION_MS + 1;
    await expect(old.commit([], [envelope(3)])).rejects.toThrow(
      'хранит события вечно',
    );
    expect(eventIds(file())).toEqual([testUuid(1), testUuid(2)]);
  });

  test('другой процесс включил outgoing между сверкой и замком открытия — отказ, память цела', async () => {
    await open().commit([], [envelope(1)]);
    rows(file(), 'DROP TABLE dmg_meta');
    const run = Database.prototype.run;
    let entered = false;
    const spy = spyOn(Database.prototype, 'run').mockImplementation(function (
      this: Database,
      ...args: Parameters<typeof run>
    ) {
      if (args[0] === 'BEGIN IMMEDIATE' && !entered) {
        entered = true;
        const other = new Database(file());
        other.run('CREATE TABLE dmg_meta (key TEXT PRIMARY KEY, value TEXT)');
        other.run(
          "INSERT INTO dmg_meta VALUES ('format', '1'), ('outgoing', '1')",
        );
        other.close();
      }
      return run.apply(this, args);
    });
    try {
      await expect(open().pending(1)).rejects.toThrow('отдаёт события наружу');
    } finally {
      spy.mockRestore();
    }
    expect(entered).toBe(true);
    expect(
      rows(file(), "SELECT 1 FROM dmg_meta WHERE key = 'outgoing'"),
    ).toHaveLength(1);
  });

  test.each<[string, Spec]>([
    ['без всего', {}],
    ['с outgoing и keep', { outgoing: OUTGOING, keep: 'forever' }],
  ])(
    'открытие уже заведённой базы (%s) не ждёт чужую запись',
    async (_, spec) => {
      await open(spec).commit([], [envelope(1)]);
      const writer = new Database(file());
      writer.run('BEGIN IMMEDIATE');
      try {
        expect(await open(spec).eventsOf(testUuid(1))).toHaveLength(1);
      } finally {
        writer.run('ROLLBACK');
        writer.close();
      }
    },
  );

  test('формат новее известного — отказ', async () => {
    await open().commit([], [envelope(1)]);
    const db = new Database(file());
    db.run("UPDATE dmg_meta SET value = '2' WHERE key = 'format'");
    db.close();
    await expectRefused(
      open(),
      `SqliteStore: ${file()} — формат 2 новее известного 1`,
    );
  });
});

describe('SqliteStore — без файла, чужой файл, проверка событий', () => {
  const dir = useTempDir('sqlite-store-files-');
  const file = () => dir().file('data', FILE);
  const open = (path = file()) =>
    new SqliteStore({
      path,
      modules: [ShopModuleDef],
      clock: () => AT,
      outgoing: OUTGOING,
    });

  test('файла нет — чтения пусты, mark и resend ничего не делают; файла и каталога не появилось', async () => {
    const store = open();
    expect(await store.eventsOf(testUuid(1))).toEqual([]);
    expect(await store.pending(10)).toEqual([]);
    expect(await store.state()).toEqual({ new: 0, refused: 0 });
    expect(await store.checkEvents()).toEqual({ checked: 0, broken: 0 });
    await store.mark([{ eventId: testUuid(1), status: 'sent' }]);
    expect(await store.resend()).toBe(0);
    expect(await store.resend(testUuid(1))).toBe(0);
    expect(existsSync(dir().file('data'))).toBe(false);
  });

  test(':memory: — пишет и читает', async () => {
    const store = open(':memory:');
    expect(await store.pending(10)).toEqual([]);
    await store.commit([put(A, undefined, 0)], [envelope(1)]);
    expect((await store.pending(10)).map((e) => e.eventId)).toEqual([
      testUuid(1),
    ]);
    await store.mark([{ eventId: testUuid(1), status: 'sent' }]);
    expect(await store.state()).toEqual({ new: 0, refused: 0 });
  });

  test('файл продукта с user_version и своей таблицей: открылся, оба на месте', async () => {
    const path = dir().file(FILE);
    const product = new Database(path, { create: true });
    product.run('CREATE TABLE own (id INTEGER)');
    product.run('INSERT INTO own VALUES (5)');
    product.run('PRAGMA user_version = 7');
    product.close();
    expect(await open(path).pending(1)).toEqual([]);
    await open(path).commit([], [envelope(1)]);
    expect(rows(path, 'PRAGMA user_version')).toEqual([{ user_version: 7 }]);
    expect(rows(path, 'SELECT id FROM own')).toEqual([{ id: 5 }]);
    expect(eventIds(path)).toEqual([testUuid(1)]);
  });

  test('испорченный конверт: pending и eventsOf называют событие, а не его слова', async () => {
    const store = open();
    await store.commit([], [envelope(1)]);
    const db = new Database(file());
    db.run("UPDATE dmg_event SET envelope = '{Иванова', status = 'new'");
    db.close();
    const text = `SqliteStore: событие ${RecEvents.changed.name} ${testUuid(1)}: конверт не прочесть`;
    for (const read of [store.pending(1), store.eventsOf(testUuid(1))]) {
      const error = await read.catch((e: unknown) => e);
      expect(String(error)).toBe(`Error: ${text}`);
    }
  });

  test.each([
    ['не объект', "'null'"],
    ['без occurredAt', "json_remove(envelope, '$.occurredAt')"],
    ['occurredAt строкой', "json_set(envelope, '$.occurredAt', 'вчера')"],
    ['чужой eventId', `json_set(envelope, '$.eventId', '${testUuid(9)}')`],
  ])('конверт %s: pending называет событие', async (_, sql) => {
    const store = open();
    await store.commit([], [envelope(1)]);
    const db = new Database(file());
    db.run(`UPDATE dmg_event SET envelope = ${sql}, status = 'new'`);
    db.close();
    await expect(store.pending(1)).rejects.toThrow(
      `SqliteStore: событие ${RecEvents.changed.name} ${testUuid(1)}: конверт не прочесть`,
    );
  });

  test('checkEvents: не по схеме, незнакомое имя и не JSON — broken, годные — нет', async () => {
    const store = open();
    await store.commit(
      [],
      [1, 2, 3, 4, 5].map((n) => envelope(n)),
    );
    const db = new Database(file());
    const break_ = (n: number, sql: string) =>
      db
        .query(`UPDATE dmg_event SET ${sql} WHERE event_id = ?`)
        .run(testUuid(n));
    break_(2, `envelope = json_set(envelope, '$.payload.text', 5)`);
    break_(3, `name = 'shop.rec.gone'`);
    break_(4, `envelope = 'не JSON'`);
    db.close();
    expect(await store.checkEvents()).toEqual({ checked: 5, broken: 3 });
  });
});

describe('SqliteStore — порты и UoW', () => {
  const dir = useTempDir('sqlite-store-uow-');
  const file = () => dir().file(FILE);

  type Rec = Committable & { readonly from: number | undefined };

  /** Агрегат версии `version`, загруженный как `from`, с одним событием. */
  const rec = (from: number | undefined, version: number): Rec => ({
    uuid: A,
    version,
    from,
    storedVersion: from,
    pullEvents: () => [RecEvents.changed.make({ text: `v${version}` })],
    markStored: () => {},
  });

  test('под ModuleStore и Outgoing; UoW пишет запись и событие, устаревшая — VERSION_CONFLICT', async () => {
    const sqlite = new SqliteStore({
      path: file(),
      modules: [ShopModuleDef],
      clock: () => AT,
    });
    const port: ModuleStore<SqliteWrite> = sqlite;
    const outgoing: Outgoing = sqlite;
    const repo: StoredRepository<Rec, SqliteWrite> = {
      aggregate: RecArDef,
      store: port,
      async save() {
        throw new Error('пишет только UoW');
      },
      writeOf: (ar) => put(ar.uuid, ar.from, ar.version),
    };
    const commit = (ar: Rec) => {
      const uow = new UnitOfWork({
        module: ShopModuleDef,
        outbox: { async put() {} },
        clock: () => AT,
        trace: Trace.fromEvent({ eventId: 'e-0', correlationId: 'c-0' }),
      });
      uow.register(ar, repo);
      return uow.commit();
    };

    expectOk(await commit(rec(undefined, 0)));
    expectOk(await commit(rec(0, 1)));
    const before = eventIds(file());
    const stale = await commit(rec(0, 1));
    expect(expectErr(stale, 'VERSION_CONFLICT').payload).toEqual({
      aggregate: 'rec',
      uuid: A,
    });
    expect(records(file())).toEqual([{ uuid: A, version: 1 }]);
    expect(eventIds(file())).toEqual(before);
    expect(before).toHaveLength(2);
    expect((await outgoing.state()).new).toBe(0);
  });
});

describe('SqliteStore — занятая база', () => {
  const dir = useTempDir('sqlite-store-busy-');
  const file = () => dir().file(FILE);
  const open = () =>
    new SqliteStore({
      path: file(),
      modules: [ShopModuleDef],
      clock: () => AT,
    });

  test('ожидание не останавливает процесс; ждущие пишутся в порядке вызовов', async () => {
    const store = open();
    await store.commit([], [envelope(10)]);
    const release = occupy(file());
    // Восемь ждущих: без очереди они не угадают порядок случайными паузами.
    const numbers = [11, 12, 13, 14, 15, 16, 17, 18];
    const waiting = numbers.map((n) => store.commit([], [envelope(n)]));
    // Таймер срабатывает, пока база ждёт.
    await Bun.sleep(30);
    release();
    await Promise.all(waiting);
    expect(eventIds(file())).toEqual([10, ...numbers].map((n) => testUuid(n)));
  });

  test('занята дольше 2 с — отказ, в базе ничего; срок считается вместе с очередью', async () => {
    const store = open();
    await store.commit([put(A, undefined, 0)], [envelope(10)]);
    const release = occupy(file());
    // Часы свои: их двигают только паузы ожидания — занятая машина не в счёт.
    let waited = 0;
    using _now = spyOn(performance, 'now').mockImplementation(() => waited);
    using _sleep = spyOn(Bun, 'sleep').mockImplementation((async (
      ms: number,
    ) => {
      waited += ms;
    }) as typeof Bun.sleep);
    const results = await Promise.allSettled([
      store.commit([put(A, 0, 1)], [envelope(11)]),
      store.commit([], [envelope(12)]),
      store.commit([], [envelope(13)]),
    ]);
    release();
    expect(results.map((r) => r.status)).toEqual([
      'rejected',
      'rejected',
      'rejected',
    ]);
    expect(waited).toBeGreaterThanOrEqual(1900);
    // Меньше клиентских 3 с; срок каждой с начала её очереди дал бы 6 с.
    expect(waited).toBeLessThan(3000);
    expect(records(file())).toEqual([{ uuid: A, version: 0 }]);
    expect(eventIds(file())).toEqual([testUuid(10)]);
  }, 60_000);
});

describe('SqliteStore — процессы', () => {
  test('два увеличивают одну запись с событием — ни потери, ни повтора', async () => {
    using dir = TempDir.create('sqlite-store-processes-');
    const path = dir.file(FILE);
    const count = 100;
    await new SqliteStore({
      path,
      modules: [ShopModuleDef],
      clock: Date.now,
    }).commit([put(testUuid(1), undefined, 0)], []);
    const writers = ['a', 'b'].map((name) =>
      Bun.spawn(
        [
          'bun',
          `${import.meta.dir}/store-writer.test-kit.ts`,
          path,
          name,
          String(count),
        ],
        { stdin: 'ignore', stdout: 'inherit', stderr: 'inherit' },
      ),
    );
    expect(await Promise.all(writers.map((w) => w.exited))).toEqual([0, 0]);
    expect(records(path)).toEqual([{ uuid: testUuid(1), version: count * 2 }]);
    const ids = eventIds(path);
    expect(ids).toHaveLength(count * 2);
    expect(new Set(ids).size).toBe(count * 2);
  }, 60_000);
});
