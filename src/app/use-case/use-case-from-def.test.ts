import { beforeEach, describe, expect, expectTypeOf, test } from 'bun:test';
import * as v from 'valibot';
import type { ReadonlyAr } from '#core/domain/aggregate/readonly-ar';
import {
  type AnyModuleDef,
  ModuleDef,
} from '#core/domain/contracts/module-def';
import {
  type AnyUseCaseDef,
  UseCaseDef,
} from '#core/domain/contracts/use-case-def';
import { allowAll } from '#core/domain/policy/rule';
import { DomainRuleDef } from '#core/domain/rules/domain-rule-def';
import {
  type Caller,
  DelegateCaller,
  GuestCaller,
  type OperationRef,
  SystemCaller,
  UserCaller,
} from '#core/kernel/caller/caller';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { ErrorDef } from '#core/kernel/errors/error-def';
import { ErrorText } from '#core/kernel/errors/error-text';
import { F } from '#core/kernel/fields/fields';
import { ok, type Result } from '#core/kernel/result/result';
import {
  CompleteTaskUcDef,
  TaskAr,
  TaskArDef,
  TaskErrors,
  TaskEvents,
  TodoModuleDef,
} from '#core/testing/example/platform/domain/todo/index';
import type { TaskState } from '#core/testing/example/platform/domain/todo/task/task.state';
import { expectErr, expectOk, testAppContext } from '#core/testing/index';
import { MemoryTasks, OWNER, T0, TASK, TASK_2, taskRow } from '../app.fixture';

const T1 = T0 + 60_000;

import { Trace } from '#core/kernel/trace/trace';
import type { ModuleDeps } from '../context';
import type { Outbox } from '../events/outbox';
import { ModuleFacades } from '../facade/module-facades';
import { CommandReplay } from '../replay/command-replay';
import { ServiceUnavailable, VersionConflict } from '../uow/repository';
import type { UnitOfWork } from '../uow/unit-of-work';
import { UseCaseFromDef } from './use-case-from-def';

const OtherErrors = ErrorDef.define('OTHER', {
  FAILED: { kind: 'conflict', label: 'Сбой', description: 'Чужая ошибка.' },
});

type User = { readonly uuid: string; hasRole(role: 'admin'): boolean };
const user = (uuid: string) =>
  new UserCaller<User>({ uuid, hasRole: () => false });
const JOB: OperationRef = { kind: 'job', module: 'todo', name: 'sweep' };
const system = new SystemCaller<User>(JOB);

/** Модуль-владелец UC теста — даёт `ref` реализации. */
const moduleOf = (...useCases: AnyUseCaseDef[]): AnyModuleDef =>
  ModuleDef.define({
    name: 'todo',
    label: 'Задачи',
    description: 'Модуль-владелец UC теста.',
    dependsOn: [],
    aggregates: [TaskArDef],
    useCases,
    reactions: [],
    jobs: [],
  });

type Deps = ModuleDeps & { readonly tasks: MemoryTasks };
/** Модули без зависимостей — фасадов нет. */
const facades = new ModuleFacades();

const REQ: Trace = Trace.fromRequest({ requestId: 'r-1' });
type Loaded = { task: TaskAr };

async function loadTask(tasks: MemoryTasks, input: { taskId: string }) {
  const task = await tasks.findById(input.taskId);
  return task ? ok({ task }) : TaskErrors.NOT_FOUND.err({ taskId: TASK });
}

/** Эталонный UC: загрузить → (Policy в базе) → операция Ar → UoW. */
class CompleteTask extends UseCaseFromDef<
  typeof CompleteTaskUcDef,
  Deps,
  Loaded
> {
  constructor(deps: Deps) {
    super(CompleteTaskUcDef, deps, TodoModuleDef);
  }

  protected load(input: { taskId: string }) {
    return loadTask(this.resolve.tasks, input);
  }

  protected async execute(
    _input: { taskId: string },
    { task }: Loaded,
    uow: UnitOfWork,
  ) {
    const res = this.mutate(task);
    if (!res.ok) return res;
    uow.register(task, this.resolve.tasks);
    return ok({});
  }

  /** Операция Ar; тесты подменяют её, чтобы получить нужный сбой. */
  mutate = (task: TaskAr) => task.complete(this.now());
}

let ctx: ReturnType<typeof testAppContext>;
let tasks: MemoryTasks;
let uc: CompleteTask;

function seed(status: TaskState['status'] = 'open'): void {
  tasks.rows.set(TASK, taskRow(TASK, status));
}

beforeEach(() => {
  ctx = testAppContext({ at: T0 });
  tasks = new MemoryTasks();
  uc = new CompleteTask({ app: ctx.app, facades, tasks });
  seed();
});

describe('UseCaseFromDef.handle — отказы до операции', () => {
  test('вид вызывающего не в callers → UNAUTHORIZED', async () => {
    const res = await uc.handle({ taskId: TASK }, new GuestCaller(), REQ);
    expect(expectErr(res, 'UNAUTHORIZED').payload).toEqual({
      callerKind: 'guest',
    });
  });

  test('невалидный вход → INPUT_VALIDATION с путём поля', async () => {
    const res = await uc.handle({ taskId: 'x' }, user(OWNER), REQ);
    const issues = expectErr(res, 'INPUT_VALIDATION').payload.issues;
    expect(issues.map((i) => i.path)).toEqual(['taskId']);
  });

  test('ошибка загрузки возвращается как есть', async () => {
    tasks.rows.clear();
    const res = await uc.handle({ taskId: TASK }, user(OWNER), REQ);
    expectErr(res, 'TASK_NOT_FOUND');
  });

  test('отказ Policy → ACCESS_DENIED с правилом', async () => {
    const res = await uc.handle({ taskId: TASK }, user('чужой'), REQ);
    expect(expectErr(res, 'ACCESS_DENIED').payload.rule).toBe('canManage');
  });

  test('system из callers без человека — Policy всё равно вызвана: ACCESS_DENIED (D-43)', async () => {
    const SystemUcDef = UseCaseDef.define({
      ...CompleteTaskUcDef,
      callers: ['system'],
    });
    class SystemComplete extends UseCaseFromDef<
      typeof SystemUcDef,
      Deps,
      Loaded
    > {
      constructor() {
        super(
          SystemUcDef,
          { app: ctx.app, facades, tasks },
          moduleOf(SystemUcDef),
        );
      }
      protected load(i: { taskId: string }) {
        return loadTask(tasks, i);
      }
      protected async execute() {
        return ok({});
      }
    }
    const res = await new SystemComplete().handle(
      { taskId: TASK },
      system,
      REQ,
    );
    expect(expectErr(res, 'ACCESS_DENIED').payload.rule).toBe('canManage');
  });

  test('системный UC с allowAll — без субъекта разрешён явно', async () => {
    const SweepUcDef = UseCaseDef.define({
      ...CompleteTaskUcDef,
      callers: ['system'],
      policy: allowAll,
    });
    class Sweep extends UseCaseFromDef<typeof SweepUcDef, Deps, Loaded> {
      constructor() {
        super(
          SweepUcDef,
          { app: ctx.app, facades, tasks },
          moduleOf(SweepUcDef),
        );
      }
      protected load(i: { taskId: string }) {
        return loadTask(tasks, i);
      }
      protected async execute() {
        return ok({});
      }
    }
    expectOk(await new Sweep().handle({ taskId: TASK }, system, REQ));
  });
});

describe('UseCaseFromDef.handle — операция', () => {
  test('Ok → сохранение, публикация, выход', async () => {
    expect(
      expectOk(await uc.handle({ taskId: TASK }, user(OWNER), REQ)),
    ).toEqual({});
    expect(tasks.rows.get(TASK)?.status).toBe('done');
    expect(ctx.published.map((e) => e.name)).toEqual([
      TaskEvents.completed.name,
    ]);
  });

  test('событие несёт след запроса: причина и correlationId', async () => {
    const trace = Trace.fromRequest({ requestId: 'r-1', correlationId: 'c-1' });
    await uc.handle({ taskId: TASK }, user(OWNER), trace);
    expect(ctx.published[0]).toMatchObject({
      cause: { kind: 'request', requestId: 'r-1' },
      correlationId: 'c-1',
    });
  });

  test('Err операции → без сохранения и публикации', async () => {
    seed('done');
    const res = await uc.handle({ taskId: TASK }, user(OWNER), REQ);
    expectErr(res, 'TASK_ALREADY_DONE');
    expect(ctx.published).toEqual([]);
  });

  test('незаявленное событие в test → SERVER_INTERNAL, ничего не записано', async () => {
    uc.mutate = (task) => task.archive(T0);
    const res = await uc.handle({ taskId: TASK }, user(OWNER), REQ);
    expectErr(res, 'SERVER_INTERNAL');
    expect(tasks.rows.get(TASK)?.status).toBe('open');
  });

  test('незаявленное событие в production — warn, операция проходит', async () => {
    const prod = testAppContext({ mode: 'production', at: T0 });
    uc = new CompleteTask({ app: prod.app, facades, tasks });
    uc.mutate = (task) => task.archive(T0);
    expectOk(await uc.handle({ taskId: TASK }, user(OWNER), REQ));
    expect(prod.published.map((e) => e.name)).toEqual([
      TaskEvents.archived.name,
    ]);
    expect(prod.logs).toEqual([
      {
        level: 'warn',
        source: 'completeTask',
        message: 'UoW: событие todo.task.archived не заявлено в emits',
      },
    ]);
  });

  test('ошибка вне errors (обход типа) в test → SERVER_INTERNAL, error в лог, ничего не записано', async () => {
    uc.mutate = () => OtherErrors.FAILED.err() as never;
    const res = await uc.handle({ taskId: TASK }, user(OWNER), REQ);
    expectErr(res, 'SERVER_INTERNAL');
    expect(tasks.rows.get(TASK)?.status).toBe('open');
    expect(ctx.logs).toEqual([
      {
        level: 'error',
        source: 'completeTask',
        message: 'Ошибка OTHER_FAILED вне errors UC (ERR-02)',
      },
    ]);
  });

  test('ошибка вне errors в production — warn, ответ как есть', async () => {
    const prod = testAppContext({ mode: 'production', at: T0 });
    uc = new CompleteTask({ app: prod.app, facades, tasks });
    uc.mutate = () => OtherErrors.FAILED.err() as never;
    const res = await uc.handle({ taskId: TASK }, user(OWNER), REQ);
    expectErr(res as never, 'OTHER_FAILED');
    expect(prod.logs).toEqual([
      {
        level: 'warn',
        source: 'completeTask',
        message: 'Ошибка OTHER_FAILED вне errors UC (ERR-02)',
      },
    ]);
  });

  test('ошибка ядра вне errors — ответ как есть, лог пуст', async () => {
    uc.mutate = () =>
      CoreErrors.VERSION_CONFLICT.err({
        aggregate: 'task',
        uuid: TASK,
      }) as never;
    const res = await uc.handle({ taskId: TASK }, user(OWNER), REQ);
    expectErr(res, 'VERSION_CONFLICT');
    expect(ctx.logs).toEqual([]);
  });

  test('исключение → SERVER_INTERNAL и запись в лог', async () => {
    tasks.failOnFind = true;
    const res = await uc.handle({ taskId: TASK }, user(OWNER), REQ);
    expectErr(res, 'SERVER_INTERNAL');
    expect(ctx.logs).toContainEqual(
      expect.objectContaining({ level: 'error', source: 'completeTask' }),
    );
  });

  test('невалидный выход → OUTPUT_VALIDATION до фиксации: ничего не сохранено и не опубликовано', async () => {
    const BadOutputUcDef = UseCaseDef.define({
      ...CompleteTaskUcDef,
      output: v.object({ taskId: v.pipe(v.string(), v.uuid()) }),
    });
    class BadOutput extends UseCaseFromDef<
      typeof BadOutputUcDef,
      Deps,
      Loaded
    > {
      constructor() {
        super(
          BadOutputUcDef,
          { app: ctx.app, facades, tasks },
          moduleOf(BadOutputUcDef),
        );
      }
      protected load(i: { taskId: string }) {
        return loadTask(tasks, i);
      }
      protected async execute(_: unknown, { task }: Loaded, uow: UnitOfWork) {
        task.complete(T0);
        uow.register(task, tasks);
        return ok({ taskId: 'не uuid' });
      }
    }
    const res = await new BadOutput().handle(
      { taskId: TASK },
      user(OWNER),
      REQ,
    );
    expectErr(res, 'OUTPUT_VALIDATION');
    expect(tasks.rows.get(TASK)?.status).toBe('open');
    expect(ctx.published).toEqual([]);
  });
});

describe('UseCaseFromDef — параллельное изменение', () => {
  test('запись изменили после загрузки → VERSION_CONFLICT, событий нет', async () => {
    uc.mutate = (task) => {
      const row = tasks.rows.get(TASK);
      if (row) tasks.rows.set(TASK, { ...row, version: row.version + 1 });
      return task.complete(T0);
    };
    const res = await uc.handle({ taskId: TASK }, user(OWNER), REQ);
    expectErr(res, 'VERSION_CONFLICT');
    expect(tasks.rows.get(TASK)?.status).toBe('open');
    expect(ctx.published).toEqual([]);
  });
});

describe('UseCaseFromDef.expectVersion — ожидаемая версия от клиента (D-57)', () => {
  /** UC сверяет версию первым шагом операции — до мутации и UoW. */
  class CompleteExpecting extends UseCaseFromDef<
    typeof CompleteTaskUcDef,
    Deps,
    Loaded
  > {
    constructor(deps: Deps) {
      super(CompleteTaskUcDef, deps, TodoModuleDef);
    }

    protected load(input: { taskId: string }) {
      return loadTask(this.resolve.tasks, input);
    }

    protected async execute(
      { expectedVersion }: { expectedVersion?: number },
      { task }: Loaded,
      uow: UnitOfWork,
    ) {
      const expected = this.expectVersion(task, expectedVersion);
      if (!expected.ok) return expected;
      const res = task.complete(this.now());
      if (!res.ok) return res;
      uow.register(task, this.resolve.tasks);
      return ok({});
    }
  }

  let expecting: CompleteExpecting;

  beforeEach(() => {
    expecting = new CompleteExpecting({ app: ctx.app, facades, tasks });
  });

  test('совпала — операция идёт', async () => {
    expectOk(
      await expecting.handle(
        { taskId: TASK, expectedVersion: 0 },
        user(OWNER),
        REQ,
      ),
    );
    expect(tasks.rows.get(TASK)?.status).toBe('done');
    expect(ctx.published.map((e) => e.name)).toEqual([
      TaskEvents.completed.name,
    ]);
  });

  test('расходится — VERSION_CONFLICT с агрегатом и uuid, без записи и событий', async () => {
    const res = await expecting.handle(
      { taskId: TASK, expectedVersion: 3 },
      user(OWNER),
      REQ,
    );
    expect(expectErr(res, 'VERSION_CONFLICT').payload).toEqual({
      aggregate: TaskArDef.name,
      uuid: TASK,
    });
    expect(tasks.rows.get(TASK)?.status).toBe('open');
    expect(tasks.rows.get(TASK)?.version).toBe(0);
    expect(ctx.published).toEqual([]);
  });

  test('не прислана — сверки нет', async () => {
    const row = tasks.rows.get(TASK);
    if (row) tasks.rows.set(TASK, { ...row, version: 5 });
    expectOk(await expecting.handle({ taskId: TASK }, user(OWNER), REQ));
    expect(tasks.rows.get(TASK)?.status).toBe('done');
  });
});

describe('UseCaseFromDef — время операции', () => {
  test('момент операции и событий — из часов приложения', async () => {
    ctx.setNow(T1);
    expectOk(await uc.handle({ taskId: TASK }, user(OWNER), REQ));
    expect(tasks.rows.get(TASK)?.completedAt).toBe(T1);
    expect(ctx.published.map((e) => e.occurredAt)).toEqual([T1]);
  });
});

describe('UseCaseFromDef — ref', () => {
  test('ref — вид, модуль и имя UC', () => {
    expect(uc.ref).toEqual({
      kind: 'useCase',
      module: 'todo',
      name: 'completeTask',
    });
  });

  test('UC не из модуля — исключение сборки', () => {
    class Alien extends UseCaseFromDef<typeof CompleteTaskUcDef, Deps, Loaded> {
      constructor() {
        super(CompleteTaskUcDef, { app: ctx.app, facades, tasks }, moduleOf());
      }
      protected load(i: { taskId: string }) {
        return loadTask(tasks, i);
      }
      protected async execute() {
        return ok({});
      }
    }
    expect(() => new Alien()).toThrow(
      'UC completeTask не входит в модуль todo',
    );
  });
});

describe('UseCaseFromDef — вызывающий system (D-43)', () => {
  const SystemUcDef = UseCaseDef.define({
    ...CompleteTaskUcDef,
    callers: ['system'],
  });
  class SystemComplete extends UseCaseFromDef<
    typeof SystemUcDef,
    Deps,
    Loaded
  > {
    constructor() {
      super(
        SystemUcDef,
        { app: ctx.app, facades, tasks },
        moduleOf(SystemUcDef),
      );
    }
    protected load(i: { taskId: string }) {
      return loadTask(tasks, i);
    }
    protected async execute() {
      return ok({});
    }
  }
  const from: OperationRef = {
    kind: 'useCase',
    module: 'notes',
    name: 'notify',
  };

  test('system не в callers → UNAUTHORIZED, в том числе с человеком', async () => {
    const res = await uc.handle(
      { taskId: TASK },
      new SystemCaller(from, user(OWNER)),
      REQ,
    );
    expect(expectErr(res, 'UNAUTHORIZED').payload).toEqual({
      callerKind: 'system',
    });
  });

  test('с человеком — Policy по субъекту человека', async () => {
    const uc = new SystemComplete();
    const own = new SystemCaller(from, user(OWNER));
    expectOk(await uc.handle({ taskId: TASK }, own, REQ));
    const alien = new SystemCaller(from, user('чужой'));
    const res = await uc.handle({ taskId: TASK }, alien, REQ);
    expect(expectErr(res, 'ACCESS_DENIED').payload.rule).toBe('canManage');
  });

  test('без человека (ER, Job) — правило без субъекта: ACCESS_DENIED', async () => {
    const res = await new SystemComplete().handle(
      { taskId: TASK },
      system,
      REQ,
    );
    expect(expectErr(res, 'ACCESS_DENIED').payload.rule).toBe('canManage');
  });

  test('наследник ослабляет checkPolicy — его право и ответственность', async () => {
    class SweepComplete extends SystemComplete {
      protected override checkPolicy(loaded: Loaded, caller: Caller<User>) {
        if (caller.person() === undefined) return ok();
        return super.checkPolicy(loaded, caller);
      }
    }
    const uc = new SweepComplete();
    expectOk(await uc.handle({ taskId: TASK }, system, REQ));
    const alien = new SystemCaller(from, user('чужой'));
    const res = await uc.handle({ taskId: TASK }, alien, REQ);
    expect(expectErr(res, 'ACCESS_DENIED').payload.rule).toBe('canManage');
  });

  test('с гостем — Policy по субъекту, которого нет: ACCESS_DENIED', async () => {
    const viaGuest = new SystemCaller<User>(from, new GuestCaller());
    const res = await new SystemComplete().handle(
      { taskId: TASK },
      viaGuest,
      REQ,
    );
    expectErr(res, 'ACCESS_DENIED');
  });
});

describe('UseCaseFromDef.subject', () => {
  const WhoAmIUcDef = UseCaseDef.define({
    ...CompleteTaskUcDef,
    callers: ['user', 'system'],
    policy: allowAll,
  });
  class WhoAmI extends UseCaseFromDef<typeof WhoAmIUcDef, Deps, Loaded, User> {
    constructor() {
      super(
        WhoAmIUcDef,
        { app: ctx.app, facades, tasks },
        moduleOf(WhoAmIUcDef),
      );
    }
    protected load(i: { taskId: string }) {
      return loadTask(tasks, i);
    }
    protected async execute(
      _: unknown,
      __: Loaded,
      ___: UnitOfWork,
      caller: Caller<User>,
    ) {
      this.seen = this.subject(caller).uuid;
      return ok({});
    }
    seen: string | undefined;
  }

  test('субъект вызывающего — для реализации', async () => {
    const uc = new WhoAmI();
    expectOk(await uc.handle({ taskId: TASK }, user(OWNER), REQ));
    expect(uc.seen).toBe(OWNER);
  });

  test('без субъекта — баг callers: SERVER_INTERNAL', async () => {
    const res = await new WhoAmI().handle({ taskId: TASK }, system, REQ);
    expectErr(res, 'SERVER_INTERNAL');
    expect(ctx.logs).toHaveLength(1);
  });
});

describe('UseCaseFromDef — типы', () => {
  test('execute не может вернуть незаявленную ошибку (ERR-02)', () => {
    class Undeclared extends UseCaseFromDef<
      typeof CompleteTaskUcDef,
      Deps,
      Loaded
    > {
      constructor() {
        super(
          CompleteTaskUcDef,
          { app: ctx.app, facades, tasks },
          TodoModuleDef,
        );
      }
      protected load(i: { taskId: string }) {
        return loadTask(tasks, i);
      }
      // @ts-expect-error: OTHER_FAILED нет в errors CompleteTaskUcDef
      protected async execute() {
        return OtherErrors.FAILED.err();
      }
    }
    expect(Undeclared).toBeDefined();
  });

  test('загруженный контекст обязан подходить Policy', () => {
    type Uc = typeof CompleteTaskUcDef;
    // @ts-expect-error: { title } не TaskCtx — Policy нечего проверять
    type WrongCtx = UseCaseFromDef<Uc, Deps, { title: string }>;
    expectTypeOf<WrongCtx>().not.toBeNever();
  });
});

describe('UseCaseFromDef — доменные правила', () => {
  let calls: string[];

  const notDone = DomainRuleDef.define({
    name: 'notDone',
    label: 'Задача не выполнена',
    description: 'Действие допустимо только над невыполненной задачей.',
    error: TaskErrors.ALREADY_DONE,
    check: (c: { readonly task: ReadonlyAr<TaskAr> }) => {
      calls.push('rule');
      return c.task.isDone() ? TaskErrors.ALREADY_DONE.err() : ok();
    },
  });

  const RuledUcDef = UseCaseDef.define({
    ...CompleteTaskUcDef,
    callers: ['user', 'system'],
    rules: [notDone],
  });

  class Ruled extends UseCaseFromDef<typeof RuledUcDef, Deps, Loaded> {
    constructor() {
      super(RuledUcDef, { app: ctx.app, facades, tasks }, moduleOf(RuledUcDef));
    }
    protected load(i: { taskId: string }) {
      return loadTask(tasks, i);
    }
    protected async execute(_: unknown, { task }: Loaded, uow: UnitOfWork) {
      calls.push('execute');
      task.complete(T0);
      uow.register(task, tasks);
      return ok({});
    }
  }

  beforeEach(() => {
    calls = [];
  });

  test('Policy отказала → правила не вызваны', async () => {
    const res = await new Ruled().handle({ taskId: TASK }, user('чужой'), REQ);
    expectErr(res, 'ACCESS_DENIED');
    expect(calls).toEqual([]);
  });

  test('правило отказало → его ошибка, execute не вызван, ничего не зафиксировано', async () => {
    seed('done');
    const res = await new Ruled().handle({ taskId: TASK }, user(OWNER), REQ);
    expectErr(res, 'TASK_ALREADY_DONE');
    expect(calls).toEqual(['rule']);
    expect(tasks.rows.get(TASK)?.status).toBe('done');
    expect(ctx.published).toEqual([]);
  });

  test('правила прошли → execute', async () => {
    expectOk(await new Ruled().handle({ taskId: TASK }, user(OWNER), REQ));
    expect(calls).toEqual(['rule', 'execute']);
  });

  test('для system правила проверяются', async () => {
    seed('done');
    const viaOwner = new SystemCaller<User>(JOB, user(OWNER));
    const res = await new Ruled().handle({ taskId: TASK }, viaOwner, REQ);
    expectErr(res, 'TASK_ALREADY_DONE');
    expect(calls).toEqual(['rule']);
  });

  test('ошибка правила обязана быть в errors UC (ERR-02)', () => {
    const UndeclaredUcDef = UseCaseDef.define({
      ...RuledUcDef,
      errors: [TaskErrors.NOT_FOUND],
    });
    class Undeclared extends UseCaseFromDef<
      typeof UndeclaredUcDef,
      Deps,
      Loaded
    > {
      constructor() {
        super(
          // @ts-expect-error: TASK_ALREADY_DONE правила нет в errors UC
          UndeclaredUcDef,
          { app: ctx.app, facades, tasks },
          moduleOf(UndeclaredUcDef),
        );
      }
      protected load(i: { taskId: string }) {
        return loadTask(tasks, i);
      }
      protected async execute() {
        return ok({});
      }
    }
    expect(Undeclared).toBeDefined();
  });

  test('контекст load и fetch вместе обязан подходить каждому правилу (D-58)', () => {
    const fewOpen = DomainRuleDef.define({
      name: 'fewOpen',
      label: 'Мало открытых',
      description: 'Открытых задач меньше предела.',
      error: TaskErrors.ARCHIVED,
      check: (c: { readonly openCount: number }) =>
        c.openCount < 3 ? ok() : TaskErrors.ARCHIVED.err(),
    });
    const TwoRulesUcDef = UseCaseDef.define({
      ...CompleteTaskUcDef,
      rules: [notDone, fewOpen],
    });
    type Fetched = { openCount: number };
    abstract class Missing extends UseCaseFromDef<
      typeof TwoRulesUcDef,
      Deps,
      Loaded
    > {
      constructor() {
        super(
          // @ts-expect-error: нет openCount — правилу fewOpen нечего проверять
          TwoRulesUcDef,
          { app: ctx.app, facades, tasks },
          moduleOf(TwoRulesUcDef),
        );
      }
    }
    abstract class FromFetch extends UseCaseFromDef<
      typeof TwoRulesUcDef,
      Deps,
      Loaded,
      User,
      Fetched
    > {
      constructor() {
        super(
          TwoRulesUcDef,
          { app: ctx.app, facades, tasks },
          moduleOf(TwoRulesUcDef),
        );
      }
    }
    expect([Missing, FromFetch]).toHaveLength(2);
  });
});

describe('UseCaseFromDef.fetch — чужие вызовы после Policy (D-58)', () => {
  let calls: string[];
  let fetched: Result<{ assignee: { active: boolean } }, OtherError>;

  type OtherError = ReturnType<typeof OtherErrors.FAILED.err>['error'];
  type Fetched = { assignee: { active: boolean } };

  const assigneeActive = DomainRuleDef.define({
    name: 'assigneeActive',
    label: 'Исполнитель активен',
    description: 'Правило над ответом зависимости из fetch.',
    error: OtherErrors.FAILED,
    check: (c: { readonly assignee: { readonly active: boolean } }) => {
      calls.push('rule');
      return c.assignee.active ? ok() : OtherErrors.FAILED.err();
    },
  });

  const FetchingUcDef = UseCaseDef.define({
    ...CompleteTaskUcDef,
    rules: [assigneeActive],
    errors: [...CompleteTaskUcDef.errors, OtherErrors.FAILED],
  });

  class Fetching extends UseCaseFromDef<
    typeof FetchingUcDef,
    Deps,
    Loaded,
    User,
    Fetched
  > {
    seen: (Loaded & Fetched) | undefined;
    constructor() {
      super(
        FetchingUcDef,
        { app: ctx.app, facades, tasks },
        moduleOf(FetchingUcDef),
      );
    }
    protected load(i: { taskId: string }) {
      calls.push('load');
      return loadTask(tasks, i);
    }
    protected override async fetch(_: { taskId: string }, loaded: Loaded) {
      calls.push('fetch');
      expect(loaded.task.uuid).toBe(TASK);
      return fetched;
    }
    protected async execute(
      _: unknown,
      loaded: Loaded & Fetched,
      uow: UnitOfWork,
    ) {
      calls.push('execute');
      this.seen = loaded;
      loaded.task.complete(T0);
      uow.register(loaded.task, tasks);
      return ok({});
    }
  }

  beforeEach(() => {
    calls = [];
    fetched = ok({ assignee: { active: true } });
  });

  test('порядок: load → fetch → правила → execute', async () => {
    expectOk(await new Fetching().handle({ taskId: TASK }, user(OWNER), REQ));
    expect(calls).toEqual(['load', 'fetch', 'rule', 'execute']);
  });

  test('Policy отказала → fetch не вызван', async () => {
    const res = await new Fetching().handle(
      { taskId: TASK },
      user('чужой'),
      REQ,
    );
    expectErr(res, 'ACCESS_DENIED');
    expect(calls).toEqual(['load']);
  });

  test('правила видят результат fetch', async () => {
    fetched = ok({ assignee: { active: false } });
    const res = await new Fetching().handle({ taskId: TASK }, user(OWNER), REQ);
    expectErr(res, 'OTHER_FAILED');
    expect(calls).toEqual(['load', 'fetch', 'rule']);
  });

  test('execute получает загруженное и результат fetch одним объектом', async () => {
    const uc = new Fetching();
    expectOk(await uc.handle({ taskId: TASK }, user(OWNER), REQ));
    expect(uc.seen?.assignee).toEqual({ active: true });
    expect(uc.seen?.task.uuid).toBe(TASK);
  });

  test('ошибка fetch возвращается как есть: правила и execute не вызваны, ничего не зафиксировано', async () => {
    fetched = OtherErrors.FAILED.err();
    const res = await new Fetching().handle({ taskId: TASK }, user(OWNER), REQ);
    expectErr(res, 'OTHER_FAILED');
    expect(calls).toEqual(['load', 'fetch']);
    expect(tasks.rows.get(TASK)?.status).toBe('open');
    expect(ctx.published).toEqual([]);
  });

  test('UC без fetch — execute получает только загруженное', async () => {
    let seen: unknown;
    class NoFetch extends CompleteTask {
      protected override async execute(
        i: { taskId: string },
        l: Loaded,
        uow: UnitOfWork,
      ) {
        seen = l;
        return super.execute(i, l, uow);
      }
    }
    const res = await new NoFetch({ app: ctx.app, facades, tasks }).handle(
      { taskId: TASK },
      user(OWNER),
      REQ,
    );
    expectOk(res);
    expect(Object.keys(seen as object)).toEqual(['task']);
  });
});

describe('UseCaseFromDef — сервис за репозиторием не ответил (D-180)', () => {
  const unavailable = {
    level: 'warn',
    source: 'completeTask',
    message: 'Сервис недоступен: polis',
    meta: { message: 'Сервис недоступен: polis', name: 'ServiceUnavailable' },
  } as const;

  const failLoad = (error: Error) => {
    tasks.findById = async () => {
      throw error;
    };
  };

  /** Завершает две задачи; вторую пишет репозиторий с этим `save`. */
  class CompleteTwo extends CompleteTask {
    constructor(
      deps: Deps,
      private readonly secondSave: () => Promise<void>,
    ) {
      super(deps);
    }

    protected override async execute(
      _input: { taskId: string },
      { task }: Loaded,
      uow: UnitOfWork,
    ) {
      const second = TaskAr.restore(taskRow(TASK_2));
      for (const ar of [task, second]) {
        const res = ar.complete(this.now());
        if (!res.ok) return res;
      }
      uow.register(task, this.resolve.tasks);
      uow.register(second, {
        aggregate: TaskArDef,
        save: this.secondSave,
      });
      return ok({});
    }
  }

  const failingOutbox = (error: Error): Outbox => ({
    async put() {
      throw error;
    },
  });

  const two = (secondSave: () => Promise<void>, outbox?: Outbox) =>
    new CompleteTwo(
      {
        app: outbox === undefined ? ctx.app : { ...ctx.app, outbox },
        facades,
        tasks,
      },
      secondSave,
    );

  const throwing = (error: Error) => async () => {
    throw error;
  };

  test('бросила загрузка → SERVICE_UNAVAILABLE с сервисом, warn без стека', async () => {
    failLoad(new ServiceUnavailable('polis'));
    const res = await uc.handle({ taskId: TASK }, user(OWNER), REQ);
    const error = expectErr(res, 'SERVICE_UNAVAILABLE');
    expect(error.payload).toEqual({ service: 'polis' });
    expect(ctx.logs).toEqual([unavailable]);
    expect(ctx.oplog.records).toEqual([
      expect.objectContaining({ result: { ok: false, error }, events: [] }),
    ]);
  });

  test('с причиной — в журнале её текст, стека нет', async () => {
    failLoad(
      new ServiceUnavailable('polis', { cause: new Error('ECONNREFUSED') }),
    );
    const res = await uc.handle({ taskId: TASK }, user(OWNER), REQ);
    expectErr(res, 'SERVICE_UNAVAILABLE');
    expect(ctx.logs).toEqual([
      {
        ...unavailable,
        meta: { ...unavailable.meta, cause: 'ECONNREFUSED' },
      },
    ]);
  });

  test('бросил save второго агрегата — тот же отказ, первый записан и его события ушли', async () => {
    const res = await two(throwing(new ServiceUnavailable('polis'))).handle(
      { taskId: TASK },
      user(OWNER),
      REQ,
    );
    expect(expectErr(res, 'SERVICE_UNAVAILABLE').payload).toEqual({
      service: 'polis',
    });
    expect(ctx.logs).toEqual([unavailable]);
    expect(ctx.oplog.records[0]?.writes.map((w) => w.uuid)).toEqual([TASK]);
    expect(ctx.published.map((e) => [e.name, e.aggregateId])).toEqual([
      [TaskEvents.completed.name, TASK],
    ]);
  });

  test.each([
    ['без причины', new ServiceUnavailable('polis')],
    [
      'с причиной',
      new ServiceUnavailable('polis', { cause: new Error('ECONNREFUSED') }),
    ],
  ])(
    'save бросил (%s), и outbox отказал → SERVER_INTERNAL, в журнале оба сбоя',
    async (_name, failure) => {
      const uc2 = two(
        throwing(failure),
        failingOutbox(new Error('outbox недоступен')),
      );
      const res = await uc2.handle({ taskId: TASK }, user(OWNER), REQ);
      expectErr(res, 'SERVER_INTERNAL');
      expect(ctx.logs.map((l) => l.level)).toEqual(['error']);
      expect(ctx.logs[0]?.meta).toMatchObject({
        message:
          'UoW: сбой сохранения (Сервис недоступен: polis), затем сбой outbox (outbox недоступен)',
      });
    },
  );

  test('всё записано, outbox бросил ServiceUnavailable → SERVER_INTERNAL, error', async () => {
    const uc2 = two(
      async () => {},
      failingOutbox(new ServiceUnavailable('broker')),
    );
    const res = await uc2.handle({ taskId: TASK }, user(OWNER), REQ);
    expectErr(res, 'SERVER_INTERNAL');
    expect(ctx.logs.map((l) => l.level)).toEqual(['error']);
    expect(ctx.logs[0]?.meta).toMatchObject({
      message: 'UoW: outbox не принял события: Сервис недоступен: broker',
      stack: expect.any(String),
    });
    expect(ctx.oplog.records[0]?.writes.map((w) => w.uuid)).toEqual([
      TASK,
      TASK_2,
    ]);
  });

  test('второй save — конфликт версии, outbox бросил ServiceUnavailable → SERVER_INTERNAL, error', async () => {
    const uc2 = two(
      throwing(new VersionConflict(TaskArDef, TASK_2)),
      failingOutbox(new ServiceUnavailable('broker')),
    );
    const res = await uc2.handle({ taskId: TASK }, user(OWNER), REQ);
    expectErr(res, 'SERVER_INTERNAL');
    expect(ctx.logs.map((l) => l.level)).toEqual(['error']);
  });

  test('команда с requestId после отказа исполняется снова', async () => {
    const replay = new CommandReplay('todo', ctx.app);
    const send = () =>
      replay.run(
        CompleteTaskUcDef,
        CompleteTaskUcDef.command({ taskId: TASK }),
        user(OWNER),
        REQ,
        () => uc.handle({ taskId: TASK }, user(OWNER), REQ),
      );
    const find = tasks.findById;
    failLoad(new ServiceUnavailable('polis'));
    expectErr(await send(), 'SERVICE_UNAVAILABLE');
    tasks.findById = find;
    expectOk(await send());
    expect(tasks.rows.get(TASK)?.status).toBe('done');
  });
});

describe('UseCaseFromDef — лог операций (D-43, Р6)', () => {
  test('успех: запись с вызывающим, следом, входом, выходом и событиями', async () => {
    ctx.setNow(T1);
    expectOk(await uc.handle({ taskId: TASK }, user(OWNER), REQ));
    expect(ctx.oplog.records).toEqual([
      {
        at: T1,
        module: 'todo',
        op: 'completeTask',
        kind: 'useCase',
        caller: { kind: 'user', subjectId: OWNER },
        trace: REQ,
        input: { taskId: TASK },
        result: { ok: true, output: {} },
        events: ctx.published.map(({ name, eventId }) => ({ name, eventId })),
        writes: [
          {
            aggregate: 'task',
            uuid: TASK,
            from: 0,
            to: 1,
            changes: expect.arrayContaining([
              { path: 'status', from: 'open', to: 'done' },
              { path: 'completedAt', from: undefined, to: T1 },
            ]),
          },
        ],
        durationMs: expect.any(Number),
      },
    ]);
    expect(ctx.oplog.records[0]?.writes[0]?.changes).toHaveLength(2);
    expect(ctx.oplog.records[0]?.events).toHaveLength(1);
    expect(ctx.oplog.records[0]?.durationMs).toBeGreaterThanOrEqual(0);
  });

  test('длительность — с точностью до 0,1 мс', async () => {
    expectOk(await uc.handle({ taskId: TASK }, user(OWNER), REQ));
    expect(String(ctx.oplog.records[0]?.durationMs)).toMatch(/^\d+(\.\d)?$/);
  });

  test('query: выход — сводка { ok, size }, записей нет (D-73)', async () => {
    const TitleUcDef = UseCaseDef.define({
      name: 'taskTitle',
      label: 'Заголовок задачи',
      description: 'Заголовок задачи по идентификатору.',
      type: 'query',
      aggregate: TaskArDef,
      callers: ['system'],
      policy: allowAll,
      input: v.object({ taskId: v.string() }),
      output: v.object({ title: v.string() }),
      errors: [TaskErrors.NOT_FOUND],
    });
    class TaskTitle extends UseCaseFromDef<typeof TitleUcDef, Deps, Loaded> {
      constructor() {
        super(
          TitleUcDef,
          { app: ctx.app, facades, tasks },
          moduleOf(TitleUcDef),
        );
      }
      protected load(i: { taskId: string }) {
        return loadTask(tasks, i);
      }
      protected async execute() {
        return ok({ title: 'Задача' });
      }
    }
    expectOk(await new TaskTitle().handle({ taskId: TASK }, system, REQ));
    const [rec] = ctx.oplog.records;
    expect(rec?.result).toEqual({
      ok: true,
      size: new TextEncoder().encode(JSON.stringify({ title: 'Задача' }))
        .length,
    });
    expect(rec?.writes).toEqual([]);
  });

  test('UNAUTHORIZED — запись отказа без событий', async () => {
    const res = await uc.handle({ taskId: TASK }, new GuestCaller(), REQ);
    const error = expectErr(res, 'UNAUTHORIZED');
    expect(ctx.oplog.records).toEqual([
      expect.objectContaining({
        caller: { kind: 'guest' },
        input: { taskId: TASK },
        result: { ok: false, error },
        events: [],
      }),
    ]);
  });

  test('INPUT_VALIDATION — вход в записи как пришёл', async () => {
    await uc.handle({ taskId: 'x' }, user(OWNER), REQ);
    const [rec] = ctx.oplog.records;
    expect(rec?.input).toEqual({ taskId: 'x' });
    expect(rec?.result).toMatchObject({
      ok: false,
      error: { code: 'INPUT_VALIDATION' },
    });
  });

  test('ACCESS_DENIED — запись отказа', async () => {
    await uc.handle({ taskId: TASK }, user('чужой'), REQ);
    expect(ctx.oplog.records[0]?.result).toMatchObject({
      ok: false,
      error: { code: 'ACCESS_DENIED' },
    });
  });

  test('VERSION_CONFLICT — запись отказа без событий', async () => {
    uc.mutate = (task) => {
      const row = tasks.rows.get(TASK);
      if (row) tasks.rows.set(TASK, { ...row, version: row.version + 1 });
      return task.complete(T0);
    };
    await uc.handle({ taskId: TASK }, user(OWNER), REQ);
    expect(ctx.oplog.records).toEqual([
      expect.objectContaining({
        result: expect.objectContaining({
          ok: false,
          error: expect.objectContaining({ code: 'VERSION_CONFLICT' }),
        }),
        events: [],
      }),
    ]);
  });

  test('исключение — запись SERVER_INTERNAL (детали — в логгере)', async () => {
    tasks.failOnFind = true;
    await uc.handle({ taskId: TASK }, user(OWNER), REQ);
    expect(ctx.oplog.records[0]?.result).toMatchObject({
      ok: false,
      error: { code: 'SERVER_INTERNAL' },
    });
  });

  test('вызывающий system — с операцией и человеком в записи', async () => {
    const SweepUcDef = UseCaseDef.define({
      ...CompleteTaskUcDef,
      callers: ['system'],
      policy: allowAll,
    });
    class Sweep extends UseCaseFromDef<typeof SweepUcDef, Deps, Loaded> {
      constructor() {
        super(
          SweepUcDef,
          { app: ctx.app, facades, tasks },
          moduleOf(SweepUcDef),
        );
      }
      protected load(i: { taskId: string }) {
        return loadTask(tasks, i);
      }
      protected async execute() {
        return ok({});
      }
    }
    const caller = new SystemCaller<User>(JOB, user(OWNER));
    await new Sweep().handle({ taskId: TASK }, caller, REQ);
    expect(ctx.oplog.records[0]?.caller).toEqual({
      kind: 'system',
      from: JOB,
      person: { kind: 'user', subjectId: OWNER },
    });
  });

  test('сбой записи лога не ломает операцию — warn в логгер', async () => {
    const broken = testAppContext({
      at: T0,
      oplog: {
        append: async () => {
          throw new Error('диск полон');
        },
      },
    });
    uc = new CompleteTask({ app: broken.app, facades, tasks });
    expectOk(await uc.handle({ taskId: TASK }, user(OWNER), REQ));
    expect(tasks.rows.get(TASK)?.status).toBe('done');
    expect(broken.logs).toMatchObject([
      {
        level: 'warn',
        source: 'completeTask',
        message: 'Не удалось записать лог операции',
        meta: { name: 'Error', message: 'диск полон' },
      },
    ]);
    expect(broken.logs).toHaveLength(1);
  });
});

describe('UseCaseFromDef — помеченные поля в логе операций (D-86)', () => {
  const SECRET = 'пароль-42';

  const LockUcDef = UseCaseDef.define({
    name: 'lockTask',
    label: 'Закрыть задачу паролем',
    description: 'UC с помеченными полями входа и выхода.',
    type: 'command',
    aggregate: TaskArDef,
    callers: ['user'],
    policy: allowAll,
    input: v.object({
      taskId: v.string(),
      password: F.sensitive(F.string('Пароль')),
    }),
    output: v.object({ echo: F.sensitive(F.string('Эхо')) }),
    errors: [TaskErrors.NOT_FOUND],
  });

  class LockTask extends UseCaseFromDef<typeof LockUcDef, Deps, Loaded> {
    constructor() {
      super(LockUcDef, { app: ctx.app, facades, tasks }, moduleOf(LockUcDef));
    }
    protected load(i: { taskId: string }) {
      return loadTask(tasks, i);
    }
    protected async execute(input: { password: string }) {
      return ok({ echo: input.password });
    }
  }

  test('вход и выход: помеченные поля [redacted], значения нет в записи', async () => {
    const lock = new LockTask();
    const out = expectOk(
      await lock.handle({ taskId: TASK, password: SECRET }, user(OWNER), REQ),
    );
    expect(out).toEqual({ echo: SECRET });
    const [rec] = ctx.oplog.records;
    expect(rec?.input).toEqual({ taskId: TASK, password: '[redacted]' });
    expect(rec?.result).toEqual({ ok: true, output: { echo: '[redacted]' } });
    expect(JSON.stringify(rec)).not.toContain(SECRET);
  });
});

describe('UseCaseFromDef — текст проблем входа и ответа (D-86, D-116)', () => {
  // Сами слова — в issue-text.test.ts; здесь только проводка: вход — текст для
  // человека, ответ — для разработчика; значения закрытого поля нет ни в
  // payload, ни в записи лога операций, ни в тексте отказа.
  const CLOSED = 'Символов должно быть не меньше 8';
  const PASSWORD = 'pw-bad';
  const PHONE = 'not-a-mail-77';

  const GuardedUcDef = UseCaseDef.define({
    name: 'guardTask',
    label: 'Закрыть задачу данными',
    description: 'UC с закрытыми полями входа и выхода для проверки текстов.',
    type: 'command',
    aggregate: TaskArDef,
    callers: ['user'],
    policy: allowAll,
    input: v.object({
      taskId: v.string(),
      title: v.pipe(v.string(), v.minLength(3)),
      password: F.secret(
        v.pipe(
          v.string(),
          v.minLength(8, (i) => `плохо: ${i.input}`),
        ),
      ),
      phone: F.sensitive(v.pipe(v.string(), v.email())),
    }),
    output: v.object({}),
    errors: [TaskErrors.NOT_FOUND],
  });

  class GuardTask extends UseCaseFromDef<typeof GuardedUcDef, Deps, Loaded> {
    constructor() {
      super(
        GuardedUcDef,
        { app: ctx.app, facades, tasks },
        moduleOf(GuardedUcDef),
      );
    }
    protected load(i: { taskId: string }) {
      return loadTask(tasks, i);
    }
    protected async execute() {
      return ok({});
    }
  }

  const valid = {
    taskId: TASK,
    title: 'Задача',
    password: 'long-enough-password',
    phone: 'a@b.kz',
  };

  /** Проблемы входа: что в payload, что записано, что в тексте отказа. */
  async function rejected(input: unknown) {
    const res = await new GuardTask().handle(input as never, user(OWNER), REQ);
    const error = expectErr(res, 'INPUT_VALIDATION');
    return {
      issues: error.payload.issues,
      logged: JSON.stringify(ctx.oplog.records),
      text: ErrorText.of(error).toString(),
    };
  }

  function expectNoLeak(
    seen: { issues: unknown; logged: string; text: string },
    values: readonly string[],
  ) {
    const payload = JSON.stringify(seen.issues);
    for (const value of values) {
      expect(payload).not.toContain(value);
      expect(seen.logged).not.toContain(value);
      expect(seen.text).not.toContain(value);
    }
  }

  test('вход: русский текст в payload, записи и тексте отказа; у закрытого поля — не текст автора', async () => {
    const input = { ...valid, title: 'ab', password: PASSWORD, phone: PHONE };
    const seen = await rejected(input);
    expect(seen.issues).toEqual([
      { path: 'title', message: 'Символов должно быть не меньше 3' },
      { path: 'password', message: CLOSED },
      { path: 'phone', message: 'Нужен адрес электронной почты' },
    ]);
    expectNoLeak(seen, [PASSWORD, PHONE]);
    expect(seen.logged).toContain(CLOSED);
    expect(seen.text).toContain(`- password: ${CLOSED}`);
  });

  test('секрет мимо своего поля: ни в payload, ни в записи, ни в тексте отказа (R-115)', async () => {
    const LEAK = 'содержимое-файла';
    const { password: _, ...rest } = valid;
    const seen = await rejected({ ...rest, pasword: LEAK, taskId: [LEAK] });
    expect(seen.issues).toEqual([
      { path: 'taskId', message: 'Нужен текст' },
      { path: 'password', message: 'Поле не заполнено' },
    ]);
    expectNoLeak(seen, [LEAK]);
    expect(ctx.oplog.records[0]?.input).toEqual({
      taskId: '[redacted]',
      title: valid.title,
      pasword: '[redacted]',
      phone: '[redacted]',
    });
  });

  test('ключ record под F.secret — ни в пути замечания, ни в записи (R-115)', async () => {
    const LEAK = '/home/чужой/файл';
    const FilesUcDef = UseCaseDef.define({
      ...GuardedUcDef,
      name: 'files',
      input: v.object({
        taskId: v.string(),
        files: F.secret(v.record(v.string(), v.pipe(v.string(), v.url()))),
      }),
    });
    class Files extends UseCaseFromDef<typeof FilesUcDef, Deps, Loaded> {
      constructor() {
        super(
          FilesUcDef,
          { app: ctx.app, facades, tasks },
          moduleOf(FilesUcDef),
        );
      }
      protected load(i: { taskId: string }) {
        return loadTask(tasks, i);
      }
      protected async execute() {
        return ok({});
      }
    }
    const input = { taskId: TASK, files: { [LEAK]: 'не ссылка' } };
    const res = await new Files().handle(input, user(OWNER), REQ);
    const error = expectErr(res, 'INPUT_VALIDATION');
    expect(error.payload.issues).toEqual([
      { path: 'files', message: 'Нужна ссылка' },
    ]);
    expect(JSON.stringify(ctx.oplog.records)).not.toContain(LEAK);
  });

  test.each([
    ['с секретом — текст исключения скрыт', F.secret, false],
    ['без секрета — как есть', F.sensitive, true],
  ])('схема входа бросила, %s (R-115)', async (_name, mark, seen) => {
    const LEAK = 'sk_live_ABC123';
    const ThrowUcDef = UseCaseDef.define({
      ...GuardedUcDef,
      name: 'throws',
      input: v.object({
        taskId: v.string(),
        key: mark(
          v.pipe(
            v.string(),
            v.check((s) => {
              throw new TypeError(`не разобрать ${s}`);
            }),
          ),
        ),
      }),
    });
    class Throws extends UseCaseFromDef<typeof ThrowUcDef, Deps, Loaded> {
      constructor() {
        super(
          ThrowUcDef,
          { app: ctx.app, facades, tasks },
          moduleOf(ThrowUcDef),
        );
      }
      protected load(i: { taskId: string }) {
        return loadTask(tasks, i);
      }
      protected async execute() {
        return ok({});
      }
    }
    const res = await new Throws().handle(
      { taskId: TASK, key: LEAK },
      user(OWNER),
      REQ,
    );
    expectErr(res, 'SERVER_INTERNAL');
    const logged = JSON.stringify(ctx.logs);
    expect(logged).toContain('TypeError');
    expect(logged.includes(LEAK)).toBe(seen);
    expect(JSON.stringify(ctx.oplog.records)).not.toContain(LEAK);
  });

  test('OUTPUT_VALIDATION: открытое поле — текст valibot с полученным значением, закрытое — без него', async () => {
    const WRONG = 'zq-sec';
    const ClosedOutUcDef = UseCaseDef.define({
      ...GuardedUcDef,
      name: 'closedOut',
      input: v.object({ taskId: v.string() }),
      output: v.object({
        echo: F.sensitive(v.pipe(v.string(), v.minLength(8))),
        count: v.number(),
      }),
    });
    class ClosedOut extends UseCaseFromDef<
      typeof ClosedOutUcDef,
      Deps,
      Loaded
    > {
      constructor() {
        super(
          ClosedOutUcDef,
          { app: ctx.app, facades, tasks },
          moduleOf(ClosedOutUcDef),
        );
      }
      protected load(i: { taskId: string }) {
        return loadTask(tasks, i);
      }
      protected async execute() {
        return ok({ echo: WRONG, count: 'много' as never });
      }
    }
    const res = await new ClosedOut().handle(
      { taskId: TASK },
      user(OWNER),
      REQ,
    );
    const error = expectErr(res, 'OUTPUT_VALIDATION');
    expect(error.payload.issues).toEqual([
      { path: 'echo', message: CLOSED },
      {
        path: 'count',
        message: 'Invalid type: Expected number but received "много"',
      },
    ]);
    expect(JSON.stringify(error.payload)).not.toContain(WRONG);
    expect(JSON.stringify(ctx.oplog.records)).not.toContain(WRONG);
    expect(ErrorText.of(error).toString()).not.toContain(WRONG);
  });
});

describe('UseCaseFromDef — заместитель (D-89)', () => {
  const principal = (): User => ({ uuid: OWNER, hasRole: () => false });
  const actor: User = { uuid: 'заместитель', hasRole: () => false };
  const delegate = (readOnly = false) =>
    new DelegateCaller<User>(principal(), actor, 'd-1', readOnly);
  const via = (person: Caller<User>) =>
    new SystemCaller<User>(
      { kind: 'useCase', module: 'notes', name: 'notify' },
      person.person(),
    );

  /** UC с заданным `callers`/`personal`/`type`; Policy и операция те же. */
  function ucWith({
    type = 'command',
    ...extra
  }: {
    callers: ['user'] | ['system'] | ['user', 'system'];
    personal?: boolean;
    type?: 'command' | 'query';
  }) {
    // query без событий: `emits` образца — только у command.
    const def =
      type === 'query'
        ? UseCaseDef.define({
            ...CompleteTaskUcDef,
            ...extra,
            type,
            emits: [],
          })
        : UseCaseDef.define({
            ...CompleteTaskUcDef,
            ...extra,
          });
    class Custom extends UseCaseFromDef<typeof def, Deps, Loaded> {
      constructor() {
        super(def, { app: ctx.app, facades, tasks }, moduleOf(def));
      }
      protected load(i: { taskId: string }) {
        return loadTask(tasks, i);
      }
      protected async execute() {
        return ok({});
      }
    }
    return new Custom();
  }

  test('callers: [system]: человеку — UNAUTHORIZED с его видом', async () => {
    const res = await ucWith({ callers: ['system'] }).handle(
      { taskId: TASK },
      user(OWNER),
      REQ,
    );
    expect(expectErr(res, 'UNAUTHORIZED').payload).toEqual({
      callerKind: 'user',
    });
  });

  test('callers: [user] допускает заместителя; лог — оба идентификатора', async () => {
    expectOk(
      await ucWith({ callers: ['user'] }).handle(
        { taskId: TASK },
        delegate(),
        REQ,
      ),
    );
    expect(ctx.oplog.records[0]?.caller).toEqual({
      kind: 'delegate',
      subjectId: OWNER,
      actorId: 'заместитель',
      delegationId: 'd-1',
    });
  });

  test('Policy вызывается для заместителя: чужая задача → ACCESS_DENIED', async () => {
    const stranger = new DelegateCaller<User>(
      { uuid: 'чужой', hasRole: () => false },
      actor,
      'd-1',
    );
    const res = await ucWith({ callers: ['user'] }).handle(
      { taskId: TASK },
      stranger,
      REQ,
    );
    expect(expectErr(res, 'ACCESS_DENIED').payload.rule).toBe('canManage');
  });

  test('callers: [system] без user: заместитель напрямую — UNAUTHORIZED', async () => {
    const res = await ucWith({ callers: ['system'] }).handle(
      { taskId: TASK },
      delegate(),
      REQ,
    );
    expect(expectErr(res, 'UNAUTHORIZED').payload).toEqual({
      callerKind: 'delegate',
    });
  });

  test('personal: заместителю отказ, reason personal, операция не выполнена', async () => {
    const res = await ucWith({ callers: ['user'], personal: true }).handle(
      { taskId: TASK },
      delegate(),
      REQ,
    );
    expect(expectErr(res, 'UNAUTHORIZED').payload).toEqual({
      callerKind: 'delegate',
      reason: 'personal',
    });
    expect(ctx.published).toEqual([]);
    expect(ctx.oplog.records[0]?.result).toMatchObject({ ok: false });
  });

  test('personal: отказ и заместителю за SystemCaller (вложенный вызов)', async () => {
    const res = await ucWith({
      callers: ['user', 'system'],
      personal: true,
    }).handle({ taskId: TASK }, via(delegate()), REQ);
    expect(expectErr(res, 'UNAUTHORIZED').payload).toEqual({
      callerKind: 'system',
      reason: 'personal',
    });
  });

  test('personal: user и system с user проходят', async () => {
    const personal = ucWith({ callers: ['user', 'system'], personal: true });
    expectOk(await personal.handle({ taskId: TASK }, user(OWNER), REQ));
    seed();
    expectOk(await personal.handle({ taskId: TASK }, via(user(OWNER)), REQ));
  });

  test('readOnly: command — отказ, reason readOnly', async () => {
    const res = await ucWith({ callers: ['user'] }).handle(
      { taskId: TASK },
      delegate(true),
      REQ,
    );
    expect(expectErr(res, 'UNAUTHORIZED').payload).toEqual({
      callerKind: 'delegate',
      reason: 'readOnly',
    });
    expect(tasks.rows.get(TASK)?.status).toBe('open');
  });

  test('readOnly: command — отказ и заместителю за SystemCaller', async () => {
    const res = await ucWith({ callers: ['user', 'system'] }).handle(
      { taskId: TASK },
      via(delegate(true)),
      REQ,
    );
    expect(expectErr(res, 'UNAUTHORIZED').payload).toEqual({
      callerKind: 'system',
      reason: 'readOnly',
    });
  });

  test('readOnly: query проходит', async () => {
    expectOk(
      await ucWith({ callers: ['user'], type: 'query' }).handle(
        { taskId: TASK },
        delegate(true),
        REQ,
      ),
    );
  });

  describe('query с записью (MAN-14, D-175)', () => {
    const WritingUcDef = UseCaseDef.define({
      ...CompleteTaskUcDef,
      callers: ['user', 'system'],
      type: 'query',
      emits: [],
    });

    /** Запрос, который меняет задачу и отдаёт её в UoW, как command. */
    class Writing extends UseCaseFromDef<typeof WritingUcDef, Deps, Loaded> {
      constructor(app: Deps['app']) {
        super(WritingUcDef, { app, facades, tasks }, moduleOf(WritingUcDef));
      }
      protected load(i: { taskId: string }) {
        return loadTask(tasks, i);
      }
      protected async execute(
        _input: { taskId: string },
        { task }: Loaded,
        uow: UnitOfWork,
      ) {
        const res = task.complete(this.now());
        if (!res.ok) return res;
        uow.register(task, this.resolve.tasks);
        return ok({});
      }
    }

    test.each([
      ['человек, test', () => user(OWNER), 'test'],
      ['человек, production', () => user(OWNER), 'production'],
      ['readOnly, test', () => delegate(true), 'test'],
      ['readOnly, production', () => delegate(true), 'production'],
      ['readOnly за SystemCaller', () => via(delegate(true)), 'production'],
    ] as const)('%s: отказ, следов нет', async (_name, caller, mode) => {
      const own = testAppContext({ mode, at: T0 });
      const res = await new Writing(own.app).handle(
        { taskId: TASK },
        caller(),
        REQ,
      );
      expectErr(res, 'SERVER_INTERNAL');
      expect(tasks.rows.get(TASK)?.status).toBe('open');
      expect(own.published).toEqual([]);
      expect(own.oplog.records[0]?.writes).toEqual([]);
      expect(own.logs.map((l) => [l.level, l.source])).toEqual([
        ['error', WritingUcDef.name],
      ]);
      expect(JSON.stringify(own.logs)).toContain('MAN-14');
    });
  });

  test('наследник с checkCaller «всегда ok» не снимает сужения заместителя', async () => {
    const personalDef = UseCaseDef.define({
      ...CompleteTaskUcDef,
      personal: true,
    });
    const open = (def: typeof CompleteTaskUcDef | typeof personalDef) => {
      class Open extends UseCaseFromDef<typeof def, Deps, Loaded> {
        constructor() {
          super(def, { app: ctx.app, facades, tasks }, moduleOf(def));
        }
        protected override checkCaller() {
          return ok();
        }
        protected load(i: { taskId: string }) {
          return loadTask(tasks, i);
        }
        protected async execute() {
          return ok({});
        }
      }
      return new Open();
    };
    const personal = await open(personalDef).handle(
      { taskId: TASK },
      delegate(),
      REQ,
    );
    expect(expectErr(personal, 'UNAUTHORIZED').payload).toMatchObject({
      reason: 'personal',
    });
    const readOnly = await open(CompleteTaskUcDef).handle(
      { taskId: TASK },
      delegate(true),
      REQ,
    );
    expect(expectErr(readOnly, 'UNAUTHORIZED').payload).toMatchObject({
      reason: 'readOnly',
    });
  });

  test('personal и readOnly вместе: reason — personal (проверяется первым)', async () => {
    const res = await ucWith({ callers: ['user'], personal: true }).handle(
      { taskId: TASK },
      delegate(true),
      REQ,
    );
    expect(expectErr(res, 'UNAUTHORIZED').payload).toMatchObject({
      reason: 'personal',
    });
  });
});
