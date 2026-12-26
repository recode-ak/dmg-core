import { beforeEach, describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { AggregateDef } from '#core/domain/aggregate/aggregate-def';
import { EventReactionDef } from '#core/domain/contracts/event-reaction-def';
import { JobDef } from '#core/domain/contracts/job-def';
import { ModuleDef } from '#core/domain/contracts/module-def';
import {
  UseCaseDef,
  type UseCaseErrorOf,
} from '#core/domain/contracts/use-case-def';
import { allowAll } from '#core/domain/policy/rule';
import {
  type Caller,
  DelegateCaller,
  SystemCaller,
  UserCaller,
} from '#core/kernel/caller/caller';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { BaseEntityFields, F } from '#core/kernel/fields/fields';
import { err, ok } from '#core/kernel/result/result';
import { Trace } from '#core/kernel/trace/trace';
import {
  GetTaskUcDef,
  TaskAr,
  TaskArDef,
  TaskErrors,
  TaskEvents,
  TodoModuleDef,
} from '#core/testing/example/platform/domain/todo/index';
import { UserEvents } from '#core/testing/example/platform/domain/users/index';
import { expectErr, expectOk, testAppContext } from '#core/testing/index';
import { StubFacade } from '#core/testing/stub-facade';
import { MemoryTasks, OWNER, T0, TASK, TASK_2, taskRow } from '../app.fixture';
import type { ModuleDeps } from '../context';
import type { EnvelopeOf } from '../events/event-envelope';
import { ModuleFacade } from '../facade/module-facade';
import { ModuleFacades } from '../facade/module-facades';
import { JobFromDef, type JobRun } from '../job/job-from-def';
import { ModuleFromDef } from '../module/module-from-def';
import { ReactionFromDef } from '../reaction/reaction-from-def';
import type { StoredRepository } from '../uow/repository';
import type { UnitOfWork } from '../uow/unit-of-work';
import { UseCaseFromDef } from '../use-case/use-case-from-def';

// Модуль-потребитель todo: UC, ER и Job вызывают `getTask` через
// `this.call` (D-43, Р5) — фасад todo в тесте — `StubFacade`.
const DigestArDef = AggregateDef.define({
  name: 'digest',
  label: 'Сводка',
  description: 'Сводка по задачам — агрегат модуля-потребителя.',
  state: v.object({ ...BaseEntityFields }),
  events: {},
  errors: {},
});

const showSpec = {
  name: 'showTask',
  label: 'Показать задачу',
  description: 'Выполнена ли задача — читает её через фасад todo.',
  type: 'query',
  aggregate: DigestArDef,
  callers: ['user'],
  policy: allowAll,
  input: v.object({ taskId: F.uuid('задачи') }),
  output: v.object({ status: v.string() }),
  errors: [TaskErrors.NOT_FOUND],
} as const;

const ShowTaskUcDef = UseCaseDef.define({ ...showSpec, calls: [GetTaskUcDef] });
/**
 * UC без `calls` — вызвать `getTask` ему нельзя по типу. Command: пробы UoW
 * ниже регистрируют в нём агрегат, query это запрещено (MAN-14).
 */
const SilentUcDef = UseCaseDef.define({
  ...showSpec,
  name: 'silent',
  type: 'command',
});
/**
 * UC без доменных ошибок: `TASK_NOT_FOUND` вызванного UC не объявлен —
 * переводит его в свой ответ, ошибки ядра отдаёт как есть (D-43, Р7).
 */
const TranslateUcDef = UseCaseDef.define({
  ...showSpec,
  name: 'translate',
  errors: [],
  calls: [GetTaskUcDef],
});

const NoteRemovedErDef = EventReactionDef.define({
  name: 'noteRemoved',
  label: 'Отметить удаление',
  description: 'Читает задачу удалённого пользователя через фасад todo.',
  on: [UserEvents.removed],
  calls: [GetTaskUcDef],
});
/** Реакция без `calls`. */
const SilentErDef = EventReactionDef.define({
  name: 'silentEr',
  label: 'Молчаливая реакция',
  description: 'Ничего не вызывает.',
  on: [UserEvents.removed],
});

const DigestJobDef = JobDef.define({
  name: 'digestJob',
  label: 'Сводка',
  description: 'Читает задачу через фасад todo.',
  schedule: { kind: 'dailyAt', hour: 3, minute: 0 },
  calls: [GetTaskUcDef],
});
/** Задание без `calls`. */
const SilentJobDef = JobDef.define({
  name: 'silentJob',
  label: 'Молчаливое задание',
  description: 'Ничего не вызывает.',
  schedule: { kind: 'dailyAt', hour: 4, minute: 0 },
});

const DigestModuleDef = ModuleDef.define({
  name: 'digest',
  label: 'Сводки',
  description: 'Модуль-потребитель фасада todo.',
  dependsOn: [TodoModuleDef],
  aggregates: [DigestArDef],
  useCases: [ShowTaskUcDef, SilentUcDef, TranslateUcDef],
  reactions: [NoteRemovedErDef, SilentErDef],
  jobs: [DigestJobDef, SilentJobDef],
});

type User = { readonly uuid: string };
const REQ = Trace.fromRequest({ requestId: 'r-1' });

class ShowTask extends UseCaseFromDef<
  typeof ShowTaskUcDef,
  ModuleDeps,
  undefined,
  User
> {
  constructor(deps: ModuleDeps, module: typeof DigestModuleDef) {
    super(ShowTaskUcDef, deps, module);
  }
  protected async load() {
    return ok(undefined);
  }
  protected async execute(
    input: { taskId: string },
    _: undefined,
    __: UnitOfWork,
    caller: Caller<User>,
    trace: Trace,
  ) {
    const task = await this.call(GetTaskUcDef, input, caller, trace);
    if (!task.ok) return task;
    return ok({ status: task.value.status });
  }
}

class Silent extends UseCaseFromDef<
  typeof SilentUcDef,
  ModuleDeps,
  undefined,
  User
> {
  constructor(deps: ModuleDeps, module: ProbeModule) {
    super(SilentUcDef, deps, module);
  }
  protected async load() {
    return ok(undefined);
  }
  protected async execute(
    input: { taskId: string },
    _: undefined,
    __: UnitOfWork,
    caller: Caller<User>,
    trace: Trace,
  ) {
    // @ts-expect-error getTask нет в calls UC silent
    await this.call(GetTaskUcDef, input, caller, trace);
    return ok({ status: 'никогда' });
  }
}

class Translate extends UseCaseFromDef<
  typeof TranslateUcDef,
  ModuleDeps,
  undefined,
  User
> {
  constructor(deps: ModuleDeps, module: typeof DigestModuleDef) {
    super(TranslateUcDef, deps, module);
  }
  protected async load() {
    return ok(undefined);
  }
  protected async execute(
    input: { taskId: string },
    _: undefined,
    __: UnitOfWork,
    caller: Caller<User>,
    trace: Trace,
  ) {
    const task = await this.call(GetTaskUcDef, input, caller, trace);
    if (task.ok) return ok({ status: task.value.status });
    if (task.error.code === TaskErrors.NOT_FOUND.code) {
      return ok({ status: 'нет задачи' });
    }
    return err(task.error);
  }
}

class NoteRemoved extends ReactionFromDef<typeof NoteRemovedErDef, ModuleDeps> {
  constructor(deps: ModuleDeps, module: typeof DigestModuleDef) {
    super(NoteRemovedErDef, deps, module);
  }
  protected async react(
    _: unknown,
    __: UnitOfWork,
    caller: SystemCaller,
    trace: Trace,
  ) {
    const task = await this.call(GetTaskUcDef, { taskId: TASK }, caller, trace);
    return task.ok ? ok() : task;
  }
}

class SilentEr extends ReactionFromDef<typeof SilentErDef, ModuleDeps> {
  constructor(deps: ModuleDeps, module: ProbeModule) {
    super(SilentErDef, deps, module);
  }
  protected async react(
    _: unknown,
    __: UnitOfWork,
    caller: SystemCaller,
    trace: Trace,
  ) {
    // @ts-expect-error у реакции silentEr нет calls
    await this.call(GetTaskUcDef, { taskId: TASK }, caller, trace);
    return ok();
  }
}

class DigestJob extends JobFromDef<typeof DigestJobDef, ModuleDeps> {
  constructor(deps: ModuleDeps, module: typeof DigestModuleDef) {
    super(DigestJobDef, deps, module);
  }
  protected async run(job: JobRun) {
    const task = await this.call(
      GetTaskUcDef,
      { taskId: TASK },
      this.caller,
      job.trace,
    );
    return { processed: task.ok ? 1 : 0, failed: task.ok ? 0 : 1 };
  }
}

class SilentJob extends JobFromDef<typeof SilentJobDef, ModuleDeps> {
  constructor(deps: ModuleDeps, module: ProbeModule) {
    super(SilentJobDef, deps, module);
  }
  protected async run(job: JobRun) {
    // @ts-expect-error у задания silentJob нет calls
    await this.call(GetTaskUcDef, { taskId: TASK }, this.caller, job.trace);
    return { processed: 0, failed: 0 };
  }
}

const removed = (): EnvelopeOf<typeof UserEvents.removed> => ({
  ...UserEvents.removed.make({ userId: OWNER }),
  eventId: 'e-removed',
  occurredAt: T0,
  aggregateId: OWNER,
  cause: { kind: 'request', requestId: 'r-1' },
  correlationId: 'c-1',
});

let todo: StubFacade<typeof TodoModuleDef>;
let deps: ModuleDeps;

beforeEach(() => {
  todo = new StubFacade(TodoModuleDef).answer(GetTaskUcDef, ({ taskId }) =>
    ok(taskRow(taskId, 'done')),
  );
  deps = {
    app: testAppContext({ at: T0 }).app,
    facades: new ModuleFacades([todo]),
  };
});

describe('OperationFromDef.call — UC (D-43, Р5)', () => {
  test('UC из calls — через фасад от SystemCaller этого UC с человеком, след тот же', async () => {
    const uc = new ShowTask(deps, DigestModuleDef);
    const user = new UserCaller<User>({ uuid: OWNER });
    const res = await uc.handle({ taskId: TASK }, user, REQ);
    expect(expectOk(res)).toEqual({ status: 'done' });
    expect(todo.received).toEqual([
      {
        def: GetTaskUcDef,
        input: { taskId: TASK },
        caller: new SystemCaller(uc.ref, user),
        trace: REQ,
      },
    ]);
  });

  test('ошибка вызванного UC — как есть', async () => {
    todo = new StubFacade(TodoModuleDef).answer(GetTaskUcDef, ({ taskId }) =>
      TaskErrors.NOT_FOUND.err({ taskId }),
    );
    const uc = new ShowTask(
      { ...deps, facades: new ModuleFacades([todo]) },
      DigestModuleDef,
    );
    const res = await uc.handle(
      { taskId: TASK },
      new UserCaller<User>({ uuid: OWNER }),
      REQ,
    );
    expect(expectErr(res, 'TASK_NOT_FOUND').payload).toEqual({ taskId: TASK });
  });

  test('необъявленная доменная ошибка вызванного UC — ошибка типа, ядра — проходит', () => {
    const notFound: UseCaseErrorOf<typeof GetTaskUcDef> =
      TaskErrors.NOT_FOUND.make({ taskId: TASK });
    const denied: UseCaseErrorOf<typeof GetTaskUcDef> =
      CoreErrors.ACCESS_DENIED.make({ rule: 'r', denyMessage: 'нет' });
    // @ts-expect-error TASK_NOT_FOUND нет в errors UC translate
    const leaked: UseCaseErrorOf<typeof TranslateUcDef> = notFound;
    const passed: UseCaseErrorOf<typeof TranslateUcDef> = denied;
    const values: readonly unknown[] = [leaked, passed];
    expect(values).toEqual([notFound, denied]);
  });

  test('доменная ошибка вызванного UC — перевод, ошибка ядра — как есть', async () => {
    const user = new UserCaller<User>({ uuid: OWNER });
    const answer = (error: UseCaseErrorOf<typeof GetTaskUcDef>) =>
      new Translate(
        {
          ...deps,
          facades: new ModuleFacades([
            new StubFacade(TodoModuleDef).answer(GetTaskUcDef, () =>
              err(error),
            ),
          ]),
        },
        DigestModuleDef,
      ).handle({ taskId: TASK }, user, REQ);
    const missing = await answer(TaskErrors.NOT_FOUND.make({ taskId: TASK }));
    expect(expectOk(missing)).toEqual({ status: 'нет задачи' });
    const denied = await answer(
      CoreErrors.ACCESS_DENIED.make({ rule: 'r', denyMessage: 'нет' }),
    );
    expect(expectErr(denied, 'ACCESS_DENIED').payload).toEqual({
      rule: 'r',
      denyMessage: 'нет',
    });
  });

  test('UC не из calls — ошибка типа (рантайм-проверки нет)', () => {
    expect(new Silent(deps, DigestModuleDef).ref.name).toBe('silent');
  });

  test('ref — от базы: вид, модуль из ModuleDef, имя', () => {
    const uc = new ShowTask(deps, DigestModuleDef);
    expect(uc.ref).toEqual({
      kind: 'useCase',
      module: 'digest',
      name: 'showTask',
    });
  });
});

describe('OperationFromDef.call — ER и Job', () => {
  test('реакция — SystemCaller реакции без человека, след события', async () => {
    const er = new NoteRemoved(deps, DigestModuleDef);
    expectOk(await er.handle(removed()));
    const [call] = todo.received;
    expect(call?.caller).toEqual(new SystemCaller(er.ref));
    expect(call?.caller.person()).toBeUndefined();
    expect(call?.trace).toEqual(
      Trace.fromEvent({ eventId: 'e-removed', correlationId: 'c-1' }),
    );
  });

  test('задание — SystemCaller задания без человека, след прогона', async () => {
    const job = new DigestJob(deps, DigestModuleDef);
    const run = Trace.forJob(DigestJobDef);
    expect(expectOk(await job.handle(run))).toEqual({
      processed: 1,
      failed: 0,
    });
    const [call] = todo.received;
    expect(call?.caller).toEqual(new SystemCaller(job.ref));
    expect(call?.trace).toBe(run);
  });

  test('ER и Job без calls — вызов не компилируется', () => {
    expect(new SilentEr(deps, DigestModuleDef).ref.name).toBe('silentEr');
    expect(new SilentJob(deps, DigestModuleDef).ref.name).toBe('silentJob');
  });
});

// Пробы `createUow`: UoW операции со сверкой по её Def (D-43, Р8). Модуль
// проб владеет агрегатом task, чтобы проверять emits и touches отдельно от
// MAN-13; чужой агрегат — та же проба в модуле digest.
const ProbeModuleDef = ModuleDef.define({
  name: 'probe',
  label: 'Пробы',
  description: 'Модуль проб UoW: владеет агрегатом задачи.',
  dependsOn: [],
  aggregates: [TaskArDef],
  useCases: [SilentUcDef],
  reactions: [SilentErDef],
  jobs: [SilentJobDef],
});
type ProbeModule = typeof ProbeModuleDef | typeof DigestModuleDef;

class UowProbeUc extends UseCaseFromDef<
  typeof SilentUcDef,
  ModuleDeps,
  undefined,
  User
> {
  constructor(deps: ModuleDeps, module: ProbeModule) {
    super(SilentUcDef, deps, module);
  }
  protected async load() {
    return ok(undefined);
  }
  protected async execute() {
    return ok({ status: 'нет' });
  }
  uow(trace: Trace): UnitOfWork {
    return this.createUow(trace);
  }
}

class UowProbeEr extends ReactionFromDef<typeof SilentErDef, ModuleDeps> {
  constructor(deps: ModuleDeps, module: ProbeModule) {
    super(SilentErDef, deps, module);
  }
  protected async react() {
    return ok();
  }
  uow(trace: Trace): UnitOfWork {
    return this.createUow(trace);
  }
}

class UowProbeJob extends JobFromDef<typeof SilentJobDef, ModuleDeps> {
  constructor(deps: ModuleDeps, module: ProbeModule) {
    super(SilentJobDef, deps, module);
  }
  protected async run() {
    return { processed: 0, failed: 0 };
  }
  uow(trace: Trace): UnitOfWork {
    return this.createUow(trace);
  }
}

const tasks = new MemoryTasks();

describe('OperationFromDef.createUow (D-43, Р8)', () => {
  test('UC — события сверяются с emits, агрегаты своего модуля не ограничены', async () => {
    const uow = new UowProbeUc(deps, ProbeModuleDef).uow(REQ);
    const task = expectOk(
      TaskAr.create({ uuid: TASK, ownerId: OWNER, title: 'Хлеб' }, T0),
    );
    uow.register(task, tasks);
    await expect(uow.commit()).rejects.toThrow(
      'UoW: событие todo.task.created не заявлено в emits',
    );
  });

  test('ER — агрегат вне touches — исключение', () => {
    const uow = new UowProbeEr(deps, ProbeModuleDef).uow(REQ);
    expect(() => uow.register(TaskAr.restore(taskRow(TASK)), tasks)).toThrow(
      'UoW: агрегат task не заявлен в touches',
    );
  });

  test('MAN-13: агрегат чужого модуля — исключение у UC, ER и Job', () => {
    const task = TaskAr.restore(taskRow(TASK));
    const uows = [
      new UowProbeUc(deps, DigestModuleDef).uow(REQ),
      new UowProbeEr(deps, DigestModuleDef).uow(REQ),
      new UowProbeJob(deps, DigestModuleDef).uow(Trace.forJob(SilentJobDef)),
    ];
    for (const uow of uows) {
      expect(() => uow.register(task, tasks)).toThrow(
        'UoW: MAN-13: агрегат task не из модуля digest',
      );
    }
  });

  test('Job — touches = scans; в production — warn от имени задания', () => {
    const prod = testAppContext({ mode: 'production', at: T0 });
    const job = new UowProbeJob({ ...deps, app: prod.app }, ProbeModuleDef);
    job
      .uow(Trace.forJob(SilentJobDef))
      .register(TaskAr.restore(taskRow(TASK)), tasks);
    expect(prod.logs.map((l) => [l.level, l.source, l.message])).toEqual([
      ['warn', 'silentJob', 'UoW: агрегат task не заявлен в touches'],
    ]);
  });
});

// Цепочка заместителя (D-89): UC модуля front вызывает UC модуля vault через
// `this.call` и настоящий фасад над `ModuleFromDef` — `personal` держит
// вызванный UC по исходному человеку. `readOnly` сквозным не проверяется:
// query вызывает только query (MAN-14), и заместитель «только чтение» до
// command в цепочке не доходит; шаг за `SystemCaller` проверяет
// use-case-from-def.test.ts.
const VaultArDef = AggregateDef.define({
  name: 'vault',
  label: 'Хранилище',
  description: 'Агрегат модуля, который вызывают из цепочки.',
  state: v.object({ ...BaseEntityFields }),
  events: {},
  errors: {},
});

const vaultSpec = {
  aggregate: VaultArDef,
  callers: ['user', 'system'],
  policy: allowAll,
  input: v.object({}),
  output: v.object({}),
  errors: [],
} as const;

const ReadSecretUcDef = UseCaseDef.define({
  ...vaultSpec,
  name: 'readSecret',
  label: 'Прочитать секрет',
  description: 'Только лично — недоступно заместителю.',
  type: 'query',
  personal: true,
});

const VaultModuleDef = ModuleDef.define({
  name: 'vault',
  label: 'Хранилище',
  description: 'Модуль, который вызывают из цепочки.',
  dependsOn: [],
  aggregates: [VaultArDef],
  useCases: [ReadSecretUcDef],
  reactions: [],
  jobs: [],
});

const relaySpec = {
  aggregate: DigestArDef,
  type: 'query',
  callers: ['user'],
  policy: allowAll,
  input: v.object({}),
  output: v.object({}),
  errors: [],
} as const;

const PeekUcDef = UseCaseDef.define({
  ...relaySpec,
  name: 'peek',
  label: 'Подсмотреть',
  description: 'Вызывает readSecret модуля vault.',
  calls: [ReadSecretUcDef],
});

const FrontModuleDef = ModuleDef.define({
  name: 'front',
  label: 'Вход',
  description: 'Модуль, начинающий цепочку.',
  dependsOn: [VaultModuleDef],
  aggregates: [DigestArDef],
  useCases: [PeekUcDef],
  reactions: [],
  jobs: [],
});

class ReadSecret extends UseCaseFromDef<
  typeof ReadSecretUcDef,
  ModuleDeps,
  undefined,
  User
> {
  constructor(deps: ModuleDeps, module: typeof VaultModuleDef) {
    super(ReadSecretUcDef, deps, module);
  }
  protected async load() {
    return ok(undefined);
  }
  protected async execute() {
    return ok({});
  }
}

class Peek extends UseCaseFromDef<
  typeof PeekUcDef,
  ModuleDeps,
  undefined,
  User
> {
  constructor(deps: ModuleDeps, module: typeof FrontModuleDef) {
    super(PeekUcDef, deps, module);
  }
  protected async load() {
    return ok(undefined);
  }
  protected async execute(
    _: Record<string, never>,
    __: undefined,
    ___: UnitOfWork,
    caller: Caller<User>,
    trace: Trace,
  ) {
    const res = await this.call(ReadSecretUcDef, {}, caller, trace);
    return res.ok ? ok({}) : res;
  }
}

describe('OperationFromDef.call — заместитель в цепочке (D-89)', () => {
  const principal: User = { uuid: OWNER };
  const actor: User = { uuid: 'заместитель' };
  const delegate = () => new DelegateCaller(principal, actor, 'd-1');

  function front() {
    const app = testAppContext({ at: T0 }).app;
    const vault = new ModuleFromDef<typeof VaultModuleDef, ModuleDeps, User>(
      VaultModuleDef,
      {
        useCases: { readSecret: ReadSecret },
        reactions: {},
        jobs: {},
      },
      { app, facades: new ModuleFacades() },
    );
    const deps = {
      app,
      facades: new ModuleFacades([new ModuleFacade(vault)]),
    };
    return new Peek(deps, FrontModuleDef);
  }

  test('personal у вызванного UC — отказ заместителю, reason personal; user проходит', async () => {
    const peek = front();
    const res = await peek.handle({}, delegate(), REQ);
    expect(expectErr(res, 'UNAUTHORIZED').payload).toEqual({
      callerKind: 'system',
      reason: 'personal',
    });
    expectOk(await peek.handle({}, new UserCaller(principal), REQ));
  });
});

// Операция над репозиторием в базе модуля: что `createUow` делает со сбоем
// `Outbox` после записи и с разными базами.
const AddTaskUcDef = UseCaseDef.define({
  name: 'addTask',
  label: 'Добавить задачу',
  description: 'Пишет задачу в базу модуля.',
  type: 'command',
  aggregate: TaskArDef,
  callers: ['user'],
  policy: allowAll,
  input: v.object({}),
  output: v.object({}),
  errors: [],
  emits: [TaskEvents.created],
});

const StoredModuleDef = ModuleDef.define({
  name: 'stored',
  label: 'База',
  description: 'Модуль с репозиторием в базе.',
  dependsOn: [],
  aggregates: [TaskArDef],
  useCases: [AddTaskUcDef],
  reactions: [],
  jobs: [],
});

const storedTasks = (): StoredRepository<TaskAr, string> => ({
  aggregate: TaskArDef,
  store: { async commit() {} },
  async save() {},
  writeOf: (ar) => ar.uuid,
});

class AddTask extends UseCaseFromDef<
  typeof AddTaskUcDef,
  ModuleDeps,
  undefined,
  User
> {
  constructor(deps: ModuleDeps) {
    super(AddTaskUcDef, deps, StoredModuleDef);
  }
  protected async load() {
    return ok(undefined);
  }
  protected async execute(
    _: Record<string, never>,
    __: undefined,
    uow: UnitOfWork,
  ) {
    const task = TaskAr.create(
      { uuid: TASK, ownerId: OWNER, title: 'Хлеб' },
      T0,
    );
    if (!task.ok) return task;
    uow.register(task.value, storedTasks());
    return ok({});
  }
}

describe('OperationFromDef.createUow — база модуля', () => {
  test('outbox бросил после записи — ответ Ok, событие и writes в журнале, одна error', async () => {
    const { app, logs, oplog } = testAppContext({ at: T0 });
    const uc = new AddTask({
      ...deps,
      app: {
        ...app,
        outbox: {
          async put() {
            throw new Error('outbox недоступен');
          },
        },
      },
    });
    const res = await uc.handle({}, new UserCaller({ uuid: OWNER }), REQ);
    expectOk(res);
    const [record] = oplog.records;
    expect(record?.events.map((e) => e.name)).toEqual(['todo.task.created']);
    expect(record?.writes.map((w) => w.uuid)).toEqual([TASK]);
    expect(logs).toEqual([
      {
        level: 'error',
        source: 'addTask',
        message:
          'UoW: записано, но outbox не принял события: todo.task.created',
        meta: expect.objectContaining({ message: 'outbox недоступен' }),
      },
    ]);
  });

  test('production: разные базы — исключение, а не warn', () => {
    const prod = testAppContext({ mode: 'production', at: T0 });
    const uow = new UowProbeUc({ ...deps, app: prod.app }, ProbeModuleDef).uow(
      REQ,
    );
    uow.register(TaskAr.restore(taskRow(TASK)), storedTasks());
    expect(() =>
      uow.register(TaskAr.restore(taskRow(TASK_2)), storedTasks()),
    ).toThrow('в разных базах');
    expect(prod.logs).toEqual([]);
  });
});
