import { describe, expect, expectTypeOf, it } from 'bun:test';
import { Def } from '#core/kernel/def/def';
import {
  ArchiveDoneErDef,
  CompleteTaskUcDef,
  GetUserUcDef,
  ListTasksUcDef,
  RemindJobDef,
  TaskArDef,
  UserArDef,
} from './contracts.fixture';
import { type AnyModuleDef, ModuleDef } from './module-def';

const Users = ModuleDef.define({
  name: 'users',
  label: 'Пользователи',
  description: 'Учётные записи.',
  external: true,
  dependsOn: [],
  aggregates: [UserArDef],
  useCases: [GetUserUcDef],
  reactions: [],
  jobs: [],
});

const Todo = ModuleDef.define({
  name: 'todo',
  label: 'Задачи',
  description: 'Список дел.',
  dependsOn: [Users],
  aggregates: [TaskArDef],
  useCases: [CompleteTaskUcDef, ListTasksUcDef],
  reactions: [ArchiveDoneErDef],
  jobs: [RemindJobDef],
});

describe('ModuleDef', () => {
  it('Def вида module; состав и зависимости ссылками', () => {
    expect(Todo).toBeInstanceOf(ModuleDef);
    expect(Todo).toBeInstanceOf(Def);
    expect(Todo.dmg).toBe('module');
    expect(Todo.dependsOn[0]).toBe(Users);
    expect(Todo.aggregates).toEqual([TaskArDef]);
    expect(Todo.useCases).toEqual([CompleteTaskUcDef, ListTasksUcDef]);
    expect(Todo.reactions).toEqual([ArchiveDoneErDef]);
    expect(Todo.jobs).toEqual([RemindJobDef]);
    expect('facade' in Todo).toBe(false);
  });

  it('external — по умолчанию false', () => {
    expect(Users.external).toBe(true);
    expect(Todo.external).toBe(false);
  });

  it('suppliedBy — имя пакета, которым поставлен модуль; без отметки — undefined и без ключа', () => {
    const Supplied = ModuleDef.define({ ...Todo, suppliedBy: 'dmg-core' });
    expect(Supplied.suppliedBy).toBe('dmg-core');
    expect(Supplied.normalize().suppliedBy).toBe('dmg-core');
    expect(Todo.suppliedBy).toBeUndefined();
    expect('suppliedBy' in Todo.normalize()).toBe(false);
  });

  it('литеральные типы состава', () => {
    expectTypeOf(Todo.name).toEqualTypeOf<'todo'>();
  });

  it('describe() — тексты без схем', () => {
    expect(Todo.describe()).toEqual({
      label: 'Задачи',
      description: 'Список дел.',
      schemas: [],
    });
  });

  it('normalize() — ссылки → имена', () => {
    expect(Todo.normalize()).toEqual({
      dmg: 'module',
      name: 'todo',
      label: 'Задачи',
      description: 'Список дел.',
      visible: false,
      external: false,
      dependsOn: ['users'],
      aggregates: ['task'],
      useCases: ['completeTask', 'listTasks'],
      reactions: ['archiveDone'],
      jobs: ['remind'],
    });
  });

  it('ownerApp — в нормализованной форме, только когда назван', () => {
    const owned = ModuleDef.define({
      name: 'users',
      label: 'Пользователи',
      description: 'Учётные записи.',
      external: true,
      ownerApp: 'accounts',
      dependsOn: [],
      aggregates: [UserArDef],
      useCases: [GetUserUcDef],
      reactions: [],
      jobs: [],
    });

    expect(owned.normalize().ownerApp).toBe('accounts');
    expect(Object.keys(Users.normalize())).not.toContain('ownerApp');
  });

  it('operations() — UC, ER и Job модуля по порядку', () => {
    expect(Todo.operations()).toEqual([
      CompleteTaskUcDef,
      ListTasksUcDef,
      ArchiveDoneErDef,
      RemindJobDef,
    ]);
    expect(Users.operations()).toEqual([GetUserUcDef]);
  });

  it('localId(def) — id агрегата или операции в сообщениях проверок: `module.name`', () => {
    expect(Todo.localId(TaskArDef)).toBe('todo.task');
    expect(Todo.localId(CompleteTaskUcDef)).toBe('todo.completeTask');
  });

  it('конкретный Def совместим с AnyModuleDef; сравнение по ссылке', () => {
    const all: readonly AnyModuleDef[] = [Todo, Users];
    expect(all.includes(Users)).toBe(true);
    const owner = new Map<AnyModuleDef, number>([[Todo, 1]]);
    expect(owner.get(Todo)).toBe(1);
  });

  it('структурная типизация: нет private/#', () => {
    type PublicShape = { [K in keyof ModuleDef]: ModuleDef[K] };
    expectTypeOf<PublicShape>().toExtend<ModuleDef>();
  });
});
