import { describe, expect, expectTypeOf, it } from 'bun:test';
import * as v from 'valibot';
import { ErrorDef } from '#core/kernel/errors/error-def';
import { BaseEntityFields, F } from '#core/kernel/fields/fields';
import { type Err, type Ok, ok, type Result } from '#core/kernel/result/result';
import type { Timestamp } from '#core/kernel/time/timestamp';
import { expectErr, expectOk } from '#core/testing/index';
import { EventDef } from '../events/event-def';
import { Aggregate } from './aggregate';
import type { ErrorsOf, EventsOf, StateOf } from './aggregate.types';
import { AggregateDef } from './aggregate-def';

const TaskState = v.object({
  ...BaseEntityFields,
  title: F.string('Название'),
  status: F.picklist(['open', 'done'], 'Статус'),
});

const TaskEvents = EventDef.define('todo.task', {
  created: {
    label: 'Задача создана',
    description: 'Появилась новая задача.',
    payload: v.object({ taskId: v.string() }),
  },
  completed: {
    label: 'Задача выполнена',
    description: 'Задача отмечена выполненной.',
    payload: v.object({ taskId: v.string() }),
  },
});

const TaskErrors = ErrorDef.define('TASK', {
  ALREADY_DONE: {
    kind: 'conflict',
    label: 'Задача уже выполнена',
    description: 'Повторно завершить задачу нельзя.',
  },
  TITLE_RESERVED: {
    kind: 'conflict',
    label: 'Название занято',
    description: 'Это название зарезервировано.',
  },
});

const TaskArDef = AggregateDef.define({
  name: 'task',
  label: 'Задача',
  description: 'Пункт списка дел.',
  state: TaskState,
  statuses: { open: { label: 'Открыта' }, done: { label: 'Выполнена' } },
  transitions: {
    complete: {
      from: ['open'],
      to: 'done',
      rejects: { done: TaskErrors.ALREADY_DONE },
    },
    // Повтор из `done` — ok без изменений (D-135).
    finish: { from: ['open'], to: 'done', idempotent: true, rejects: {} },
  },
  events: TaskEvents,
  errors: TaskErrors,
});

type TaskError = ErrorsOf<typeof TaskArDef>;

class TaskAr extends Aggregate<typeof TaskArDef> {
  private constructor(
    state: StateOf<typeof TaskArDef>,
    events?: readonly EventsOf<typeof TaskArDef>[],
  ) {
    super(TaskArDef, state, events);
  }

  static create(
    uuid: string,
    title: string,
    at: Timestamp,
  ): Result<TaskAr, TaskError> {
    const created = TaskEvents.created.make({ taskId: uuid });
    const state = {
      ...TaskAr.newState(uuid, at),
      title,
      status: 'open' as const,
    };
    return ok(new TaskAr(state, [created]));
  }

  static restore(snapshot: StateOf<typeof TaskArDef>): TaskAr {
    return new TaskAr(snapshot);
  }

  complete(at: Timestamp): Result<void, TaskError> {
    return this.transition('complete', at, (draft, emit) => {
      emit(TaskEvents.completed.make({ taskId: draft.uuid }));
      return ok();
    });
  }

  /** Сколько раз переход `finish` дошёл до `apply`. */
  applied = 0;

  finish(at: Timestamp) {
    return this.transition('finish', at, (draft, emit) => {
      this.applied++;
      emit(TaskEvents.completed.make({ taskId: draft.uuid }));
      return ok(this.applied);
    });
  }

  // Переход, который пытается сам выставить другой статус.
  completeWrongly(at: Timestamp): Result<void, TaskError> {
    return this.transition('complete', at, (draft) => {
      draft.status = 'open';
      return ok();
    });
  }

  // Меняет черновик до проверки — чтобы показать откат при Err.
  rename(title: string, at: Timestamp): Result<void, TaskError> {
    return this.change(at, (draft, emit) => {
      draft.title = title;
      emit(TaskEvents.completed.make({ taskId: draft.uuid }));
      if (title === 'резерв') return TaskErrors.TITLE_RESERVED.err();
      return ok();
    });
  }

  // Статус меняется мимо transition.
  reopen(at: Timestamp): Result<void, TaskError> {
    return this.change(at, (draft) => {
      draft.status = 'open';
      return ok();
    });
  }

  isDone(): boolean {
    return this.state.status === 'done';
  }
}

const SecretArDef = AggregateDef.define({
  name: 'secret',
  label: 'Секрет',
  description: 'Сейф с пин-кодом, который не отдаётся наружу.',
  state: v.object({
    ...BaseEntityFields,
    label: F.string('Название'),
    pin: F.string('Пин-код'),
  }),
  events: {},
  errors: {},
});

type SecretView = { readonly uuid: string; readonly label: string };

class SecretAr extends Aggregate<typeof SecretArDef, SecretView> {
  private constructor(state: StateOf<typeof SecretArDef>) {
    super(SecretArDef, state);
  }

  static restore(snapshot: StateOf<typeof SecretArDef>): SecretAr {
    return new SecretAr(snapshot);
  }

  /** Пин-код наружу не уходит. */
  override view(): SecretView {
    return { uuid: this.state.uuid, label: this.state.label };
  }
}

const ID = '7b0c1f5e-4a5b-4c8e-9a51-2f6d3e8b9c10';
const T0 = Date.UTC(2026, 0, 1);
const T1 = Date.UTC(2026, 0, 2);
const secret = {
  uuid: ID,
  createdAt: T0,
  updatedAt: T0,
  version: 0,
  label: 'Сейф',
};

const stored = (status: 'open' | 'done') => ({
  uuid: ID,
  createdAt: T0,
  updatedAt: T0,
  version: 3,
  title: 'Купить хлеб',
  status,
});

describe('AggregateDef.define', () => {
  it('Def несёт метаданные, статусы, переходы и ссылки на группы', () => {
    expect(TaskArDef.dmg).toBe('aggregate');
    expect(TaskArDef.name).toBe('task');
    expect(TaskArDef.label).toBe('Задача');
    expect(TaskArDef.statuses.done.label).toBe('Выполнена');
    expect(TaskArDef.transitions.complete).toEqual({
      from: ['open'],
      to: 'done',
      rejects: { done: TaskErrors.ALREADY_DONE },
    });
    expect(TaskArDef.events).toBe(TaskEvents);
    expect(TaskArDef.errors).toBe(TaskErrors);
  });

  it('state Def читает запись без updatedAt как updatedAt = createdAt', () => {
    const { updatedAt: _, ...legacy } = stored('open');
    expect(v.parse(TaskArDef.state, legacy).updatedAt).toBe(T0);
    expect(v.parse(TaskArDef.state, stored('open')).updatedAt).toBe(T0);
    expect(TaskArDef.state.entries).toBe(TaskState.entries);
  });

  it('статусы обязаны покрыть все значения `status` состояния', () => {
    AggregateDef.define({
      name: 'task',
      label: 'Задача',
      description: 'Пункт списка дел.',
      state: TaskState,
      // @ts-expect-error нет статуса `done`
      statuses: { open: { label: 'Открыта' } },
      transitions: {},
      events: TaskEvents,
      errors: TaskErrors,
    });
    expect(true).toBe(true);
  });
});

describe('Aggregate', () => {
  describe('create', () => {
    it('создаёт агрегат и накапливает событие создания', () => {
      const ar = expectOk(TaskAr.create(ID, 'Купить хлеб', T0));
      expect(ar.uuid).toBe(ID);
      expect(ar.pullEvents()).toEqual([
        { name: 'todo.task.created', payload: { taskId: ID } },
      ]);
    });

    it('pullEvents() выдаёт события один раз', () => {
      const ar = expectOk(TaskAr.create(ID, 'Купить хлеб', T0));
      ar.pullEvents();
      expect(ar.pullEvents()).toEqual([]);
    });
  });

  describe('restore', () => {
    it('восстанавливает без событий', () => {
      const ar = TaskAr.restore(stored('open'));
      expect(ar.snapshot()).toEqual(stored('open'));
      expect(ar.pullEvents()).toEqual([]);
    });

    it('невалидный снимок — исключение (данные повреждены)', () => {
      expect(() => TaskAr.restore({ ...stored('open'), title: '' })).toThrow(
        'task',
      );
    });
  });

  it('snapshot() — копия, не ссылка на состояние', () => {
    const ar = TaskAr.restore(stored('open'));
    const copy = ar.snapshot();
    copy.status = 'done';
    expect(ar.isDone()).toBe(false);
  });

  describe('view (D-44)', () => {
    it('по умолчанию — копия состояния, как snapshot()', () => {
      const ar = TaskAr.restore(stored('open'));
      const view: StateOf<typeof TaskArDef> = ar.view();
      expect(view).toEqual(stored('open'));
      view.status = 'done';
      expect(ar.isDone()).toBe(false);
    });

    it('переопределение — своя форма выхода со своим типом', () => {
      const ar = SecretAr.restore({ ...secret, pin: '1234' });
      const view: SecretView = ar.view();
      expect(view).toEqual({ uuid: ID, label: 'Сейф' });
      // @ts-expect-error скрытое поле не входит в тип выхода
      expect(view.pin).toBeUndefined();
    });
  });

  describe('change', () => {
    it('Ok фиксирует черновик, ставит updatedAt моментом операции и накапливает событие', () => {
      const ar = TaskAr.restore(stored('open'));
      expectOk(ar.complete(T1));
      expect(ar.snapshot()).toEqual({
        ...stored('done'),
        updatedAt: T1,
        version: 4,
      });
      expect(ar.pullEvents()).toEqual([
        { name: 'todo.task.completed', payload: { taskId: ID } },
      ]);
    });

    it('Err не меняет состояние', () => {
      const ar = TaskAr.restore(stored('done'));
      expectErr(ar.complete(T1), 'TASK_ALREADY_DONE');
      expect(ar.snapshot()).toEqual(stored('done'));
    });

    it('Err отбрасывает изменённый черновик и его события', () => {
      const ar = TaskAr.restore(stored('open'));
      expectErr(ar.rename('резерв', T1), 'TASK_TITLE_RESERVED');
      expect(ar.snapshot()).toEqual(stored('open'));
      expect(ar.pullEvents()).toEqual([]);
    });

    it('невалидный черновик — исключение, состояние и события прежние', () => {
      const ar = TaskAr.restore(stored('open'));
      expect(() => ar.rename('', T1)).toThrow('task');
      expect(ar.snapshot()).toEqual(stored('open'));
      expect(ar.pullEvents()).toEqual([]);
    });

    it('смена статуса через change — исключение: статус меняет только transition', () => {
      const ar = TaskAr.restore(stored('done'));
      expect(() => ar.reopen(T1)).toThrow('transition');
      expect(ar.isDone()).toBe(true);
    });
  });

  describe('transition', () => {
    it('статус вне `from` — объявленный в Def отказ, состояние прежнее', () => {
      const ar = TaskAr.restore(stored('done'));
      expectErr(ar.complete(T1), 'TASK_ALREADY_DONE');
      expect(ar.snapshot()).toEqual(stored('done'));
      expect(ar.pullEvents()).toEqual([]);
    });

    it('повтор (`idempotent`): из `to` — ok без apply, версии, updatedAt и событий', () => {
      const ar = TaskAr.restore(stored('done'));
      expect(ar.finish(T1)).toEqual({ ok: true, value: undefined });
      expect(ar.applied).toBe(0);
      expect(ar.snapshot()).toEqual(stored('done'));
      expect(ar.version).toBe(ar.storedVersion as number);
      expect(ar.pullEvents()).toEqual([]);
    });

    it('повтор (`idempotent`): из `from` — обычный переход', () => {
      const ar = TaskAr.restore(stored('open'));
      expect(ar.finish(T1)).toEqual({ ok: true, value: 1 });
      expect(ar.isDone()).toBe(true);
      expect(ar.version).toBe(4);
      expect(ar.pullEvents()).toHaveLength(1);
    });

    it('повтор (`idempotent`): в типе результата — `Ok<void>` повтора, у прочих переходов его нет', () => {
      const ar = TaskAr.restore(stored('open'));
      expectTypeOf(ar.finish(T1)).toEqualTypeOf<
        Ok<number> | Ok<void> | Err<never>
      >();
      expectTypeOf(ar.complete(T1)).toEqualTypeOf<Result<void, TaskError>>();
    });

    it('статус `to` ставит база; apply не меняет его', () => {
      const ar = TaskAr.restore(stored('open'));
      expect(() => ar.completeWrongly(T1)).toThrow('done');
      expect(ar.isDone()).toBe(false);
    });
  });

  describe('версия (оптимистичная блокировка)', () => {
    it('create на базе newState — создан и изменён в at, версия 0', () => {
      const ar = expectOk(TaskAr.create(ID, 'Купить хлеб', T0));
      expect(ar.snapshot()).toMatchObject({
        uuid: ID,
        createdAt: T0,
        updatedAt: T0,
        version: 0,
      });
    });

    it('aggregateName — имя Def агрегата (для VERSION_CONFLICT, D-57)', () => {
      const ar = expectOk(TaskAr.create(ID, 'Купить хлеб', T0));
      expect(ar.aggregateName).toBe(TaskArDef.name);
    });

    it('новый агрегат — версия 0, сохранённой версии нет', () => {
      const ar = expectOk(TaskAr.create(ID, 'Купить хлеб', T0));
      expect(ar.version).toBe(0);
      expect(ar.storedVersion).toBeUndefined();
    });

    it('новый после markStored — сохранённой считается текущая версия', () => {
      const ar = expectOk(TaskAr.create(ID, 'Купить хлеб', T0));
      expectOk(ar.complete(T1));
      ar.markStored();
      expect(ar.storedVersion).toBe(1);
    });

    it('restore снимка нового агрегата — уже не новый (версия 0)', () => {
      const created = expectOk(TaskAr.create(ID, 'Купить хлеб', T0));
      expect(TaskAr.restore(created.snapshot()).storedVersion).toBe(0);
    });

    it('restore записи, прошедшей через JSON, — не новый', () => {
      const created = expectOk(TaskAr.create(ID, 'Купить хлеб', T0));
      const row = JSON.parse(JSON.stringify(created.snapshot()));
      expect(TaskAr.restore(row).storedVersion).toBe(0);
    });

    it('снимок без версии (данные до D-36) читается как версия 0', () => {
      const { version: _, ...legacy } = stored('open');
      expect(TaskAr.restore(legacy as never).version).toBe(0);
    });

    it('снимок без updatedAt (legacy до первой мутации) — updatedAt = createdAt', () => {
      const { updatedAt: _, ...legacy } = { ...stored('open'), createdAt: T1 };
      expect(TaskAr.restore(legacy as never).snapshot().updatedAt).toBe(T1);
    });

    it('каждая мутация увеличивает версию; сохранённая — версия при загрузке', () => {
      const ar = TaskAr.restore(stored('open'));
      expectOk(ar.rename('Купить молоко', T1));
      expectOk(ar.complete(T1));
      expect(ar.version).toBe(5);
      expect(ar.storedVersion).toBe(3);
    });

    it('Err версию не меняет', () => {
      const ar = TaskAr.restore(stored('done'));
      expectErr(ar.complete(T1), 'TASK_ALREADY_DONE');
      expect(ar.version).toBe(3);
    });

    it('markStored — после записи сохранённой считается текущая версия', () => {
      const ar = TaskAr.restore(stored('open'));
      expectOk(ar.complete(T1));
      ar.markStored();
      expect(ar.storedVersion).toBe(4);
    });
  });
  describe('baselineState и currentState — состояния для патча в логе (D-86)', () => {
    it('create — базы нет', () => {
      const ar = expectOk(TaskAr.create(ID, 'Купить хлеб', T0));
      expect(ar.baselineState).toBeUndefined();
      expect(ar.currentState).toMatchObject({ uuid: ID, title: 'Купить хлеб' });
    });

    it('restore — база равна загруженному state', () => {
      const ar = TaskAr.restore(stored('open'));
      expect(ar.baselineState).toEqual(stored('open'));
      expect(ar.currentState).toEqual(stored('open'));
    });

    it('после мутации база прежняя, current — новый', () => {
      const ar = TaskAr.restore(stored('open'));
      expectOk(ar.complete(T1));
      expect(ar.baselineState).toEqual(stored('open'));
      expect(ar.currentState).toEqual({
        ...stored('done'),
        updatedAt: T1,
        version: 4,
      });
    });

    it('Err — current не меняется', () => {
      const ar = TaskAr.restore(stored('open'));
      expectErr(ar.rename('резерв', T1), 'TASK_TITLE_RESERVED');
      expect(ar.currentState).toEqual(stored('open'));
    });

    it('markStored — база равна current', () => {
      const ar = TaskAr.restore(stored('open'));
      expectOk(ar.complete(T1));
      ar.markStored();
      expect(ar.baselineState).toEqual(ar.currentState);
      expect(ar.baselineState).toMatchObject({ status: 'done', version: 4 });
    });

    it('create, затем markStored — база появляется', () => {
      const ar = expectOk(TaskAr.create(ID, 'Купить хлеб', T0));
      ar.markStored();
      expect(ar.baselineState).toEqual(ar.currentState);
    });
  });
});
