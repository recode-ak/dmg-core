import { beforeEach, describe, expect, test } from 'bun:test';
import { Trace } from '#core/kernel/trace/trace';
import {
  TaskAr,
  TaskArDef,
  TaskEvents,
  TodoModuleDef,
} from '#core/testing/example/platform/domain/todo/index';
import { UserArDef } from '#core/testing/example/platform/domain/users/user/user.ar';
import { expectErr, expectOk } from '#core/testing/index';
import type { EventEnvelope } from '../events/event-envelope';
import type { Outbox } from '../events/outbox';
import {
  type ModuleStore,
  type Repository,
  ServiceUnavailable,
  type StoredRepository,
  VersionConflict,
} from './repository';
import {
  type Committable,
  UnitOfWork,
  type UnitOfWorkContext,
} from './unit-of-work';

const AT = Date.UTC(2026, 9, 18, 12, 0);
const A = 'a1b2c3d4-0000-4000-8000-00000000000a';
const B = 'a1b2c3d4-0000-4000-8000-00000000000b';
const OWNER = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
const TRACE = Trace.fromEvent({ eventId: 'e-0', correlationId: 'c-0' });

type Write = { readonly uuid: string; readonly version: number };

type Commit = {
  readonly writes: readonly Write[];
  readonly events: readonly EventEnvelope[];
};

/** Поддельная база: копит вызовы `commit`, бросает заданное. */
class FakeStore implements ModuleStore<Write> {
  readonly calls: Commit[] = [];
  failure: unknown;

  async commit(
    writes: readonly Write[],
    events: readonly EventEnvelope[],
  ): Promise<void> {
    log.push('commit');
    this.calls.push({ writes, events });
    if (this.failure !== undefined) throw this.failure;
  }
}

function storedRepo(base = store): StoredRepository<TaskAr, Write> {
  return {
    aggregate: TaskArDef,
    store: base,
    async save(ar) {
      log.push(`save ${ar.uuid}`);
    },
    writeOf(ar) {
      // Репозиторий продукта — класс: `writeOf` зовётся с его `this`.
      expect(this.store).toBe(base);
      log.push(`writeOf ${ar.uuid}`);
      return { uuid: ar.uuid, version: ar.version };
    },
  };
}

function task(uuid: string): TaskAr {
  return expectOk(TaskAr.create({ uuid, ownerId: OWNER, title: 'Задача' }, AT));
}

/** Записанная задача без изменений. */
function loaded(uuid: string): TaskAr {
  return TaskAr.restore({ ...task(uuid).snapshot(), version: 2 });
}

/** Агрегат без state и событий. */
function plain(uuid: string): Committable {
  return {
    uuid,
    version: 1,
    storedVersion: 0,
    pullEvents: () => [],
    markStored: () => {},
  };
}

function plainStored(base = store): StoredRepository<Committable, Write> {
  return {
    aggregate: TaskArDef,
    store: base,
    async save() {},
    writeOf: (ar) => ({ uuid: ar.uuid, version: ar.version }),
  };
}

let log: string[];
let batches: (readonly EventEnvelope[])[];
let store: FakeStore;

const outbox: Outbox = {
  async put(envelopes) {
    log.push('put');
    batches.push(envelopes);
  },
};

function unit(ctx: Partial<UnitOfWorkContext> = {}): UnitOfWork {
  return new UnitOfWork({
    module: TodoModuleDef,
    outbox,
    trace: TRACE,
    clock: () => AT,
    ...ctx,
  });
}

beforeEach(() => {
  log = [];
  batches = [];
  store = new FakeStore();
});

describe('UnitOfWork.commit с базой модуля', () => {
  test('один commit с записями и событиями, outbox — той же партией после него', async () => {
    const uow = unit();
    uow.register(task(A), storedRepo());
    uow.register(task(B), storedRepo());
    const sent = expectOk(await uow.commit());
    expect(log).toEqual([`writeOf ${A}`, `writeOf ${B}`, 'commit', 'put']);
    expect(store.calls).toHaveLength(1);
    const [call] = store.calls;
    expect(call?.writes.map((w) => w.uuid)).toEqual([A, B]);
    expect(call?.events.map((e) => e.aggregateId)).toEqual([A, B]);
    expect(batches).toEqual([call?.events ?? []]);
    expect(sent).toEqual(
      (call?.events ?? []).map(({ name, eventId }) => ({ name, eventId })),
    );
    expect(uow.published).toEqual(sent);
  });

  test('пишется только изменённый, writes — один', async () => {
    const changed = loaded(B);
    expectOk(changed.complete(AT));
    const uow = unit();
    uow.register(loaded(A), storedRepo());
    uow.register(changed, storedRepo());
    expectOk(await uow.commit());
    expect(store.calls[0]?.writes).toEqual([{ uuid: B, version: 3 }]);
    expect(uow.writes.map((w) => [w.uuid, w.from, w.to])).toEqual([[B, 2, 3]]);
    expect(changed.storedVersion).toBe(3);
  });

  test('нет изменённых и событий — ни commit, ни outbox', async () => {
    const uow = unit();
    uow.register(loaded(A), storedRepo());
    uow.register(loaded(B), storedRepo());
    expect(expectOk(await uow.commit())).toEqual([]);
    expect(log).toEqual([]);
    expect(uow.writes).toEqual([]);
  });

  test('новый агрегат без мутаций после create — пишется', async () => {
    const uow = unit();
    uow.register(task(A), storedRepo());
    expectOk(await uow.commit());
    expect(store.calls[0]?.writes).toEqual([{ uuid: A, version: 0 }]);
    expect(uow.writes[0]?.from).toBeNull();
  });
});

describe('UnitOfWork.commit с базой модуля — сбой записи', () => {
  /** Две загруженные изменённые задачи, зарегистрированные в `uow`. */
  function registerTwo(uow: UnitOfWork, repo = storedRepo()) {
    const tasks = [loaded(A), loaded(B)];
    for (const ar of tasks) {
      expectOk(ar.complete(AT));
      uow.register(ar, repo);
    }
    return tasks;
  }

  function expectNothingWritten(uow: UnitOfWork, tasks: readonly TaskAr[]) {
    expect(uow.writes).toEqual([]);
    expect(uow.published).toEqual([]);
    expect(tasks.map((t) => t.storedVersion)).toEqual([2, 2]);
    expect(batches).toEqual([]);
  }

  test('конфликт версии на втором — VERSION_CONFLICT с его uuid, не записано ничего', async () => {
    store.failure = new VersionConflict(TaskArDef, B);
    const uow = unit();
    const tasks = registerTwo(uow);
    const res = await uow.commit();
    expect(expectErr(res, 'VERSION_CONFLICT').payload).toEqual({
      aggregate: 'task',
      uuid: B,
    });
    expectNothingWritten(uow, tasks);
  });

  test('прочее исключение commit — то же самое наружу, не записано ничего', async () => {
    const failure = new Error('база недоступна');
    store.failure = failure;
    const uow = unit();
    const tasks = registerTwo(uow);
    expect(await uow.commit().catch((e: unknown) => e)).toBe(failure);
    expectNothingWritten(uow, tasks);
  });

  test('writeOf бросил — исключение, commit не зван', async () => {
    const failure = new Error('не сериализуется');
    const uow = unit();
    const tasks = registerTwo(uow, {
      ...storedRepo(),
      writeOf: () => {
        throw failure;
      },
    });
    expect(await uow.commit().catch((e: unknown) => e)).toBe(failure);
    expect(store.calls).toEqual([]);
    expectNothingWritten(uow, tasks);
  });

  test('незаявленное событие — исключение до writeOf и commit', async () => {
    const uow = unit({ emits: [] });
    uow.register(task(A), storedRepo());
    await expect(uow.commit()).rejects.toThrow(
      'событие todo.task.created не заявлено в emits',
    );
    expect(log).toEqual([]);
  });
});

describe('UnitOfWork.commit с базой модуля — сбой outbox', () => {
  const failure = new Error('outbox недоступен');
  const failing: Outbox = {
    async put() {
      throw failure;
    },
  };

  test('Ok с событиями, один error; writes, published и storedVersion — как после записи', async () => {
    const reported: [string, unknown][] = [];
    const uow = unit({
      outbox: failing,
      error: (message, error) => reported.push([message, error]),
    });
    const ar = loaded(A);
    expectOk(ar.complete(AT));
    uow.register(ar, storedRepo());
    uow.register(task(B), storedRepo());
    const sent = expectOk(await uow.commit());
    expect(sent.map((e) => e.name)).toEqual([
      'todo.task.completed',
      'todo.task.created',
    ]);
    expect(uow.published).toEqual(sent);
    expect(uow.writes.map((w) => w.uuid)).toEqual([A, B]);
    expect(ar.storedVersion).toBe(3);
    expect(reported).toEqual([
      [
        'UoW: записано, но outbox не принял события: todo.task.completed, todo.task.created',
        failure,
      ],
    ]);
  });

  test('без error в контексте — исключение outbox, записанное видно', async () => {
    const uow = unit({ outbox: failing });
    uow.register(task(A), storedRepo());
    expect(await uow.commit().catch((e: unknown) => e)).toBe(failure);
    expect(uow.writes.map((w) => w.uuid)).toEqual([A]);
    expect(uow.published.map((e) => e.name)).toEqual(['todo.task.created']);
  });

  describe('outbox бросил ServiceUnavailable — потеря событий не выдаётся за него (D-180)', () => {
    const lost = new ServiceUnavailable('broker');
    const unavailable: Outbox = {
      async put() {
        throw lost;
      },
    };
    const wrapped = new Error(
      'UoW: outbox не принял события: Сервис недоступен: broker',
      { cause: lost },
    );

    test('без error в контексте — обычный Error с причиной', async () => {
      const uow = unit({ outbox: unavailable });
      uow.register(task(A), storedRepo());
      const error = await uow.commit().catch((e: unknown) => e);
      expect(error).not.toBeInstanceOf(ServiceUnavailable);
      expect(error).toEqual(wrapped);
      expect((error as Error).cause).toBe(lost);
    });

    test('с error в контексте — Ok, в error тот же обычный Error', async () => {
      const reported: unknown[] = [];
      const uow = unit({
        outbox: unavailable,
        error: (_message, error) => reported.push(error),
      });
      uow.register(task(A), storedRepo());
      expectOk(await uow.commit());
      expect(reported).toEqual([wrapped]);
    });
  });

  test('записи без событий — outbox не зван', async () => {
    const uow = unit();
    uow.register(TaskAr.restore(task(A).snapshot()), storedRepo());
    const fresh = { ...plain(B), storedVersion: undefined };
    uow.register(fresh, plainStored());
    expectOk(await uow.commit());
    expect(store.calls).toHaveLength(1);
    expect(batches).toEqual([]);
  });

  test('события без изменённых агрегатов — commit с пустыми writes', async () => {
    const uow = unit();
    const event = TaskEvents.completed.make({ taskId: A, ownerId: OWNER });
    uow.register(
      { ...plain(A), storedVersion: 1, pullEvents: () => [event] },
      plainStored(),
    );
    expectOk(await uow.commit());
    expect(store.calls[0]?.writes).toEqual([]);
    expect(store.calls[0]?.events.map((e) => e.name)).toEqual([event.name]);
  });
});

describe('UnitOfWork.commit с базой модуля — повтор', () => {
  test('повторный commit после изменения — патч от записанного состояния', async () => {
    const ar = task(A);
    const first = unit();
    first.register(ar, storedRepo());
    expectOk(await first.commit());
    expectOk(ar.complete(AT));
    const next = unit();
    next.register(ar, storedRepo());
    expectOk(await next.commit());
    expect(
      [...(next.writes[0]?.changes ?? [])].map((c) => c.path).sort(),
    ).toEqual(['completedAt', 'status']);
  });

  test('повторная регистрация — одна запись', async () => {
    const ar = task(A);
    const uow = unit();
    uow.register(ar, storedRepo());
    uow.register(ar, storedRepo());
    expectOk(await uow.commit());
    expect(store.calls[0]?.writes).toHaveLength(1);
  });
});

describe('UnitOfWork.register — базы агрегатов', () => {
  /** Модуль с двумя агрегатами: имена в текстах различаются. */
  const module = { name: 'todo', aggregates: [TaskArDef, UserArDef] };
  const otherStore = new FakeStore();
  const userRepo: Repository<Committable> = {
    aggregate: UserArDef,
    async save() {},
  };
  const storedUserRepo = (base: FakeStore) => ({
    ...plainStored(base),
    aggregate: UserArDef,
  });
  const only = (field: 'store' | 'writeOf'): Repository<Committable> => {
    const { store: base, writeOf, ...repo } = plainStored();
    const half = field === 'store' ? { store: base } : { writeOf };
    return { ...repo, ...half };
  };

  type Step = () => readonly Repository<Committable>[];
  const cases: readonly [string, Step, string][] = [
    [
      'есть только store',
      () => [only('store')],
      'UoW: репозиторий task: нужны оба, store и writeOf',
    ],
    [
      'есть только writeOf',
      () => [only('writeOf')],
      'UoW: репозиторий task: нужны оба, store и writeOf',
    ],
    [
      'базы разные',
      () => [plainStored(), storedUserRepo(otherStore)],
      'UoW: агрегаты task и user — в разных базах: одной фиксацией их не записать',
    ],
    [
      'у первого база есть, у второго нет',
      () => [plainStored(), userRepo],
      'UoW: агрегат task — в базе модуля, user — нет: одной фиксацией их не записать',
    ],
    [
      'у первого базы нет, у второго есть',
      () => [userRepo, plainStored()],
      'UoW: агрегат task — в базе модуля, user — нет: одной фиксацией их не записать',
    ],
  ];

  /** Зарегистрировать все репозитории, кроме последнего; вернуть его. */
  function prepare(uow: UnitOfWork, repos: readonly Repository<Committable>[]) {
    repos.slice(0, -1).forEach((repo, i) => {
      uow.register(plain(i === 0 ? A : B), repo);
    });
    const last = repos.at(-1) as Repository<Committable>;
    return () => uow.register(plain(OWNER), last);
  }

  test.each(cases)('%s — исключение', (_, repos, message) => {
    expect(prepare(unit({ module }), repos())).toThrow(message);
  });

  test.each(cases)(
    '%s, с onViolation — тоже исключение',
    (_, repos, message) => {
      const violations: string[] = [];
      const uow = unit({
        module,
        onViolation: (m) => violations.push(m),
      });
      expect(prepare(uow, repos())).toThrow(message);
      expect(violations).toEqual([]);
    },
  );

  test('повторная регистрация того же агрегата без базы — исключение', () => {
    const uow = unit({ module });
    const ar = plain(A);
    uow.register(ar, plainStored());
    expect(() =>
      uow.register(ar, { ...userRepo, aggregate: TaskArDef }),
    ).toThrow('UoW: агрегат task — в базе модуля, task — нет');
  });

  test('репозиторий с узким W и репозиторий без базы принимаются типом', async () => {
    const narrow: StoredRepository<TaskAr, Write> = storedRepo();
    const plainRepo: Repository<TaskAr> = {
      aggregate: TaskArDef,
      async save() {},
    };
    const withBase = unit();
    withBase.register(task(A), narrow);
    expectOk(await withBase.commit());
    const without = unit();
    without.register(task(B), plainRepo);
    expectOk(await without.commit());
    expect(store.calls).toHaveLength(1);
  });
});
