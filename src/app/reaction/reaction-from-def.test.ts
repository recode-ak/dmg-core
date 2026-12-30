import { beforeEach, describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { EventReactionDef } from '#core/domain/contracts/event-reaction-def';
import {
  type AnyModuleDef,
  ModuleDef,
} from '#core/domain/contracts/module-def';
import { EventDef } from '#core/domain/events/event-def';
import { SystemCaller } from '#core/kernel/caller/caller';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import type { DomainError } from '#core/kernel/errors/error';
import { F } from '#core/kernel/fields/fields';
import { ok, type Result } from '#core/kernel/result/result';
import type { Cause, Trace } from '#core/kernel/trace/trace';
import {
  ReleaseRemovedUserTasksErDef,
  TaskAr,
  TaskArDef,
  TaskEvents,
  TodoModuleDef,
} from '#core/testing/example/platform/domain/todo/index';
import {
  UserArDef,
  UserEvents,
  UsersModuleDef,
} from '#core/testing/example/platform/domain/users/index';
import {
  expectErr,
  expectOk,
  MemoryBus,
  SettlingBus,
  testAppContext,
} from '#core/testing/index';
import { MemoryTasks, OWNER, T0, TASK, TASK_2, taskRow } from '../app.fixture';
import type { ModuleDeps } from '../context';
import type { EnvelopeOf } from '../events/event-envelope';
import { InProcEventBus } from '../events/in-proc-event-bus';
import type { Inbox } from '../events/inbox';
import { ModuleFacades } from '../facade/module-facades';
import { ServiceUnavailable } from '../uow/repository';
import type { UnitOfWork } from '../uow/unit-of-work';
import { ReactionFromDef } from './reaction-from-def';

const removed = (): EnvelopeOf<typeof UserEvents.removed> => ({
  ...UserEvents.removed.make({ userId: OWNER }),
  eventId: 'e-removed',
  occurredAt: T0,
  aggregateId: OWNER,
  cause: { kind: 'request', requestId: 'r-1' },
  correlationId: 'c-1',
});

type Deps = ModuleDeps & { readonly tasks: MemoryTasks };
/** Модули без зависимостей — фасадов нет. */
const facades = new ModuleFacades();

class ReleaseRemovedUserTasks extends ReactionFromDef<
  typeof ReleaseRemovedUserTasksErDef,
  Deps
> {
  /** Тесты подменяют шаг, чтобы получить нужный сбой или вызов. */
  step = async (
    event: EnvelopeOf<typeof UserEvents.removed>,
    uow: UnitOfWork,
    caller: SystemCaller,
    deps: Deps,
  ): Promise<Result<void, DomainError>> => {
    this.seen = caller;
    for (const task of await deps.tasks.findByOwner(event.payload.userId)) {
      const res = task.archive(this.now());
      if (!res.ok) return res;
      uow.register(task, deps.tasks);
    }
    return ok();
  };
  seen: SystemCaller | undefined;

  constructor(deps: Deps, module: AnyModuleDef = TodoModuleDef) {
    super(ReleaseRemovedUserTasksErDef, deps, module);
  }

  protected react(
    event: EnvelopeOf<typeof UserEvents.removed>,
    uow: UnitOfWork,
    caller: SystemCaller,
    trace: Trace,
  ) {
    this.seenTrace = trace;
    return this.step(event, uow, caller, this.resolve);
  }
  seenTrace: Trace | undefined;
}

let ctx: ReturnType<typeof testAppContext>;
let tasks: MemoryTasks;
let er: ReleaseRemovedUserTasks;

beforeEach(() => {
  ctx = testAppContext({ at: T0 });
  tasks = new MemoryTasks();
  tasks.rows.set(TASK, taskRow(TASK));
  tasks.rows.set(TASK_2, taskRow(TASK_2, 'done'));
  er = new ReleaseRemovedUserTasks({ app: ctx.app, facades, tasks });
});

describe('ReactionFromDef.handle', () => {
  test('Ok → фиксация и события с причиной и SystemCaller реакции', async () => {
    expectOk(await er.handle(removed()));
    expect(tasks.rows.get(TASK)?.status).toBe('archived');
    const event: Cause = { kind: 'event', eventId: 'e-removed' };
    expect(
      ctx.published.map((e) => [e.name, e.cause, e.correlationId]),
    ).toEqual([
      [TaskEvents.archived.name, event, 'c-1'],
      [TaskEvents.archived.name, event, 'c-1'],
    ]);
    // Вызывающий — в записи реакции в логе операций, не в конверте (Р7).
    expect(ctx.published[0]).not.toHaveProperty('caller');
    expect(ctx.oplog.records[0]?.caller).toEqual(
      new SystemCaller(er.ref).toLog(),
    );
  });

  test('ref — вид, модуль и имя реакции', () => {
    expect(er.ref).toEqual({
      kind: 'eventReaction',
      module: 'todo',
      name: 'releaseRemovedUserTasks',
    });
  });

  test('ER не из модуля — исключение сборки', () => {
    expect(
      () =>
        new ReleaseRemovedUserTasks(
          { app: ctx.app, facades, tasks },
          UsersModuleDef,
        ),
    ).toThrow('ER releaseRemovedUserTasks не входит в модуль users');
  });

  test('для вызова UC — SystemCaller без человека (D-43) и след цепочки', async () => {
    await er.handle(removed());
    expect(er.seen).toEqual(new SystemCaller(er.ref));
    expect(er.seen?.person()).toBeUndefined();
    expect(er.seenTrace?.toLog()).toEqual({
      cause: { kind: 'event', eventId: 'e-removed' },
      correlationId: 'c-1',
    });
  });

  test('Err → без фиксации, запись в лог', async () => {
    tasks.rows.set(TASK, taskRow(TASK, 'archived'));
    expectErr(await er.handle(removed()), 'TASK_ARCHIVED');
    expect(tasks.rows.get(TASK_2)?.status).toBe('done');
    expect(ctx.logs).toContainEqual(
      expect.objectContaining({
        level: 'error',
        source: 'releaseRemovedUserTasks',
      }),
    );
  });

  test('конфликт версии → VERSION_CONFLICT, событий нет, запись в лог', async () => {
    const archive = er.step;
    er.step = async (event, uow, caller, deps) => {
      const res = await archive(event, uow, caller, deps);
      const row = tasks.rows.get(TASK);
      if (row) tasks.rows.set(TASK, { ...row, version: row.version + 1 });
      return res;
    };
    expectErr(await er.handle(removed()), 'VERSION_CONFLICT');
    expect(ctx.published).toEqual([]);
    expect(ctx.logs.map((l) => l.level)).toEqual(['error']);
  });

  test('исключение → SERVER_INTERNAL и запись в лог', async () => {
    er.step = async () => {
      throw new Error('диск недоступен');
    };
    expectErr(await er.handle(removed()), 'SERVER_INTERNAL');
    expect(ctx.logs.map((l) => l.level)).toEqual(['error']);
  });

  test('сервис не ответил → SERVICE_UNAVAILABLE и warn; повтор того же события исполняется (D-180)', async () => {
    const archive = er.step;
    er.step = async () => {
      throw new ServiceUnavailable('polis');
    };
    const res = await er.handle(removed());
    expect(expectErr(res, 'SERVICE_UNAVAILABLE')).toMatchObject({
      payload: { service: 'polis' },
    });
    expect(ctx.logs).toEqual([
      {
        level: 'warn',
        source: 'releaseRemovedUserTasks',
        message: 'Сервис недоступен: polis',
        meta: {
          message: 'Сервис недоступен: polis',
          name: 'ServiceUnavailable',
        },
      },
    ]);
    er.step = archive;
    expectOk(await er.handle(removed()));
    expect(tasks.rows.get(TASK)?.status).toBe('archived');
  });

  test('возвращённый Err(SERVICE_UNAVAILABLE) — отказ в логе уровня error', async () => {
    er.step = async () =>
      CoreErrors.SERVICE_UNAVAILABLE.err({ service: 'polis' });
    expectErr(await er.handle(removed()), 'SERVICE_UNAVAILABLE');
    expect(ctx.logs.map((l) => [l.level, l.message])).toEqual([
      ['error', 'Отказ: SERVICE_UNAVAILABLE'],
    ]);
  });

  test('агрегат вне touches → SERVER_INTERNAL', async () => {
    er.step = async (_e, uow) => {
      const task = TaskAr.restore(taskRow(TASK));
      uow.register(task, { aggregate: UserArDef, save: async () => {} });
      return ok();
    };
    expectErr(await er.handle(removed()), 'SERVER_INTERNAL');
  });
});

describe('ReactionFromDef — лог операций (D-43, Р6)', () => {
  test('успех: вход — событие, события реакции', async () => {
    expectOk(await er.handle(removed()));
    const event = removed();
    expect(ctx.oplog.records).toEqual([
      {
        at: T0,
        module: 'todo',
        op: 'releaseRemovedUserTasks',
        kind: 'eventReaction',
        caller: { kind: 'system', from: er.ref },
        trace: {
          cause: { kind: 'event', eventId: 'e-removed' },
          correlationId: 'c-1',
        },
        input: event,
        result: { ok: true, output: null },
        events: ctx.published.map(({ name, eventId }) => ({ name, eventId })),
        writes: ctx.published.map(({ aggregateId }) =>
          expect.objectContaining({ aggregate: 'task', uuid: aggregateId }),
        ),
        durationMs: expect.any(Number),
      },
    ]);
    expect(ctx.oplog.records[0]?.events).toHaveLength(2);
  });

  test('отказ — запись с ошибкой', async () => {
    tasks.rows.set(TASK, taskRow(TASK, 'archived'));
    const error = expectErr(await er.handle(removed()), 'TASK_ARCHIVED');
    expect(ctx.oplog.records).toEqual([
      expect.objectContaining({ result: { ok: false, error }, events: [] }),
    ]);
  });

  test('исключение — запись SERVER_INTERNAL', async () => {
    er.step = async () => {
      throw new Error('диск недоступен');
    };
    await er.handle(removed());
    expect(ctx.oplog.records[0]?.result).toMatchObject({
      ok: false,
      error: { code: 'SERVER_INTERNAL' },
    });
  });
});

describe('ReactionFromDef — production', () => {
  test('агрегат чужого модуля вне touches — два warn, реакция проходит', async () => {
    const prod = testAppContext({ mode: 'production', at: T0 });
    er = new ReleaseRemovedUserTasks({ app: prod.app, facades, tasks });
    er.step = async (_e, uow) => {
      const task = TaskAr.restore(taskRow(TASK));
      uow.register(task, { aggregate: UserArDef, save: async () => {} });
      return ok();
    };
    expectOk(await er.handle(removed()));
    expect(prod.logs.map((l) => [l.level, l.message])).toEqual([
      ['warn', 'UoW: MAN-13: агрегат user не из модуля todo'],
      ['warn', 'UoW: агрегат user не заявлен в touches'],
    ]);
  });
});

describe('ReactionFromDef.subscribe', () => {
  test('реагирует на событие из шины', async () => {
    const bus = new MemoryBus();
    er.subscribe(bus);
    bus.publish(removed());
    await new Promise((r) => setTimeout(r, 0));
    expect(tasks.rows.get(TASK)?.status).toBe('archived');
  });
});

describe('ReactionFromDef — повтор доставки (D-47)', () => {
  test('тот же eventId — второй раз реакция не исполняется', async () => {
    expectOk(await er.handle(removed()));
    const published = ctx.published.length;
    let ran = false;
    er.step = async () => {
      ran = true;
      return ok();
    };
    expectOk(await er.handle(removed()));
    expect(ran).toBe(false);
    expect(ctx.published).toHaveLength(published);
    expect(ctx.oplog.records).toHaveLength(1);
    expect(ctx.logs).toContainEqual({
      level: 'debug',
      source: 'releaseRemovedUserTasks',
      message: 'Повтор доставки e-removed отброшен',
    });
  });

  test('после отказа тот же eventId доставляется снова', async () => {
    tasks.rows.set(TASK, taskRow(TASK, 'archived'));
    expectErr(await er.handle(removed()), 'TASK_ARCHIVED');
    tasks.rows.set(TASK, taskRow(TASK));
    expectOk(await er.handle(removed()));
    expect(tasks.rows.get(TASK)?.status).toBe('archived');
  });

  test('после исключения тот же eventId доставляется снова', async () => {
    const archive = er.step;
    er.step = async () => {
      throw new Error('диск недоступен');
    };
    expectErr(await er.handle(removed()), 'SERVER_INTERNAL');
    er.step = archive;
    expectOk(await er.handle(removed()));
  });

  test('новый eventId — реакция исполняется', async () => {
    expectOk(await er.handle(removed()));
    let ran = false;
    er.step = async () => {
      ran = true;
      return ok();
    };
    expectOk(await er.handle({ ...removed(), eventId: 'e-removed-2' }));
    expect(ran).toBe(true);
  });
});

describe('ReactionFromDef — сбой inbox (ERR-07)', () => {
  /** Inbox с подменой `claim`/`release`; по умолчанию принимает всё. */
  function inbox(over: Partial<Inbox>): Inbox {
    return {
      claim: async () => true,
      release: async () => {},
      ...over,
    };
  }

  test('сбой claim → SERVER_INTERNAL, запись в лог операций и error в логгер', async () => {
    const failing = inbox({
      claim: async () => {
        throw new Error('inbox недоступен');
      },
    });
    er = new ReleaseRemovedUserTasks({
      app: { ...ctx.app, inbox: failing },
      facades,
      tasks,
    });
    let ran = false;
    er.step = async () => {
      ran = true;
      return ok();
    };
    expectErr(await er.handle(removed()), 'SERVER_INTERNAL');
    expect(ran).toBe(false);
    expect(ctx.oplog.records).toEqual([
      expect.objectContaining({
        result: {
          ok: false,
          error: expect.objectContaining({ code: 'SERVER_INTERNAL' }),
        },
        events: [],
      }),
    ]);
    expect(ctx.logs).toEqual([
      expect.objectContaining({
        level: 'error',
        source: 'releaseRemovedUserTasks',
        message: 'Непредвиденный сбой',
      }),
    ]);
  });

  test('сбой release после отказа → исходный отказ и error в логгер', async () => {
    const failing = inbox({
      release: async () => {
        throw new Error('inbox недоступен');
      },
    });
    er = new ReleaseRemovedUserTasks({
      app: { ...ctx.app, inbox: failing },
      facades,
      tasks,
    });
    tasks.rows.set(TASK, taskRow(TASK, 'archived'));
    expectErr(await er.handle(removed()), 'TASK_ARCHIVED');
    expect(ctx.logs).toContainEqual(
      expect.objectContaining({
        level: 'error',
        source: 'releaseRemovedUserTasks',
        message: 'Не удалось снять доставку e-removed',
      }),
    );
  });

  test('сбой claim — доставка не снимается: занята ли она, неизвестно', async () => {
    let released = false;
    const failing = inbox({
      claim: async () => {
        throw new Error('inbox недоступен');
      },
      release: async () => {
        released = true;
      },
    });
    er = new ReleaseRemovedUserTasks({
      app: { ...ctx.app, inbox: failing },
      facades,
      tasks,
    });
    expectErr(await er.handle(removed()), 'SERVER_INTERNAL');
    expect(released).toBe(false);
  });
});

describe('ReactionFromDef — помеченные поля в логе операций (D-86)', () => {
  const SECRET = 'пароль-42';

  const NoteEvents = EventDef.define('notes.note', {
    posted: {
      label: 'Заметка опубликована',
      description: 'Событие с помеченным полем payload.',
      payload: v.object({
        noteId: v.string(),
        text: F.sensitive(F.string('Текст')),
      }),
    },
  });

  const ReadNoteErDef = EventReactionDef.define({
    name: 'readNote',
    label: 'Прочитать заметку',
    description: 'ER на событие с помеченным полем.',
    on: [NoteEvents.posted],
    touches: [TaskArDef],
  });

  class ReadNote extends ReactionFromDef<typeof ReadNoteErDef, Deps> {
    constructor() {
      super(
        ReadNoteErDef,
        { app: ctx.app, facades, tasks },
        ModuleDef.define({
          name: 'todo',
          label: 'Задачи',
          description: 'Модуль-владелец ER теста.',
          dependsOn: [],
          aggregates: [TaskArDef],
          useCases: [],
          reactions: [ReadNoteErDef],
          jobs: [],
        }),
      );
    }
    protected async react() {
      return ok();
    }
  }

  test('вход — конверт: payload помеченного поля [redacted], значения нет в записи', async () => {
    const envelope = {
      ...NoteEvents.posted.make({ noteId: 'n-1', text: SECRET }),
      eventId: 'e-note',
      occurredAt: T0,
      aggregateId: 'n-1',
      cause: { kind: 'request' as const, requestId: 'r-1' },
      correlationId: 'c-1',
    };
    expectOk(await new ReadNote().handle(envelope));
    const [rec] = ctx.oplog.records;
    expect(rec?.input).toEqual({
      ...envelope,
      payload: { noteId: 'n-1', text: '[redacted]' },
    });
    expect(JSON.stringify(rec)).not.toContain(SECRET);
  });
});

describe('ReactionFromDef: вход читателя', () => {
  test('подписка помечена реакцией: deliver её не зовёт, publish зовёт', async () => {
    const bus = new MemoryBus();
    er.subscribe(bus);

    await bus.deliver(removed());
    expect(tasks.rows.get(TASK)?.status).toBe('open');

    bus.publish(removed());
    await Bun.sleep(0);
    expect(er.seen).toBeDefined();
  });

  test('handleUnclaimed дважды — два исполнения, Inbox не занят', async () => {
    let runs = 0;
    er.step = async () => {
      runs += 1;
      return ok();
    };

    expectOk(await er.handleUnclaimed(removed()));
    expectOk(await er.handleUnclaimed(removed()));
    expect(runs).toBe(2);

    expectOk(await er.handle(removed()));
    expect(runs).toBe(3);
  });
});

describe('переопределённый handleUnclaimed', () => {
  /** Наследник оборачивает реакцию — замком или счётчиком. */
  class Wrapped extends ReleaseRemovedUserTasks {
    wrapped = 0;
    broken = 0;
    readonly results: string[] = [];
    override async handleUnclaimed(
      event: EnvelopeOf<typeof UserEvents.removed>,
    ) {
      this.wrapped += 1;
      if (this.wrapped <= this.broken) throw new Error('замок');
      const res = await super.handleUnclaimed(event);
      this.results.push(res.ok ? 'ok' : res.error.code);
      return res;
    }
  }
  let wrapped: Wrapped;
  beforeEach(() => {
    wrapped = new Wrapped({ app: ctx.app, facades, tasks });
  });
  const deliver = async () => {
    const bus = new SettlingBus(new InProcEventBus(ctx.app.logger));
    wrapped.subscribe(bus);
    bus.publish(removed());
    await bus.delivered();
  };
  const errors = () => ctx.logs.filter(({ level }) => level === 'error');
  const down = (times: number) => {
    let calls = 0;
    wrapped.step = async () => {
      if (++calls <= times) throw new Error('диск');
      return ok();
    };
  };

  test('handle зовёт переопределение', async () => {
    expectOk(await wrapped.handle(removed()));
    expect(wrapped.wrapped).toBe(1);
  });

  test('подписка зовёт его на каждой попытке, повторы — info', async () => {
    down(2);
    await deliver();
    expect(wrapped.wrapped).toBe(3);
    expect(errors()).toHaveLength(1);
  });

  test('переопределение бросило — отказ, который повторяется', async () => {
    wrapped.broken = 2;
    down(0);
    await deliver();
    expect(wrapped.wrapped).toBe(3);
    expect(errors()).toHaveLength(1);
  });

  test('payload, что не берёт JSON, не подменяет отказ домена', async () => {
    let runs = 0;
    wrapped.step = async () => {
      runs += 1;
      const { error } = CoreErrors.SERVER_INTERNAL.err();
      return {
        ok: false,
        error: {
          ...error,
          kind: 'conflict',
          code: 'TASK_ARCHIVED',
          payload: { size: 1n },
        },
      };
    };
    await deliver();
    expect(runs).toBe(1);
    expect(wrapped.results).toEqual(['TASK_ARCHIVED']);
    expect(errors().map((r) => r.message)).toEqual(['Отказ: TASK_ARCHIVED']);
  });

  test('переопределение бросило в handle — отказ, доставка снята', async () => {
    wrapped.broken = 1;
    expectErr(await wrapped.handle(removed()), 'SERVER_INTERNAL');
    expectOk(await wrapped.handle(removed()));
    expect(wrapped.wrapped).toBe(2);
  });
});
