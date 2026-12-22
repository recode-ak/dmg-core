// Сломанные Def процесса: свой экземпляр на каждый тест, потому что порча —
// `Object.assign` поверх готового Def.
import { AppDef } from '../../domain/contracts/app-def';
import type { AnyModuleDef } from '../../domain/contracts/module-def';
import { ProcessDef } from '../../domain/process/process-def';
import type { AnyProcessDef } from '../../domain/process/process-def.types';
import {
  CreateTaskUcDef,
  TodoModuleDef,
} from '../../testing/example/platform/domain/todo/contract';
import { UsersModuleDef } from '../../testing/example/platform/domain/users/contract';

const TEXTS = { label: 'Этап', description: 'Что происходит.' };

/** Этап вне программы; поля поверх — в том числе невозможные по типу спеки. */
export const stage = (over: Record<string, unknown> = {}) => ({
  ...TEXTS,
  who: ['owner'],
  operations: [],
  outside: true,
  next: [] as readonly unknown[],
  ...over,
});

export function brokenProcess(
  stages: Record<string, unknown>,
  name = 'probe',
): AnyProcessDef {
  const def = ProcessDef.define({
    name,
    label: 'Проба',
    description: 'Процесс для проверки сломанного Def.',
    actors: { owner: 'Владелец' },
    outcomes: { done: 'Готово' },
    stages: {},
  });
  return Object.assign(def, { stages });
}

export const appOf = (
  processes: readonly AnyProcessDef[],
  modules: readonly AnyModuleDef[] = [TodoModuleDef, UsersModuleDef],
) =>
  AppDef.define({
    name: 'example',
    label: 'Приложение',
    description: 'Проба.',
    modules,
    processes,
  });

const single = (stages: Record<string, unknown>) => () =>
  appOf([brokenProcess(stages)]);

/** Случаи, при которых граф строится: смысл процесса проверяет не поставщик. */
export const BUILDABLE: readonly [string, () => ReturnType<typeof appOf>][] = [
  ['нет этапов', single({})],
  ['этап `1`', single({ a: stage(), 1: stage() })],
  ['`a` и `a/b` вместе', single({ a: stage(), 'a/b': stage() })],
  ['цель `zz`', single({ a: stage({ next: [{ when: 'w', to: 'zz' }] }) })],
  [
    'цель `constructor`',
    single({ a: stage({ next: [{ when: 'w', to: 'constructor' }] }) }),
  ],
  [
    'исход `toString`',
    single({ a: stage({ next: [{ when: 'w', outcome: 'toString' }] }) }),
  ],
  ['без цели', single({ a: stage({ next: [{ when: 'w' }] }) })],
  ['участника нет в actors', single({ a: stage({ who: ['zz'] }) })],
  ['участник `toString`', single({ a: stage({ who: ['toString'] }) })],
  [
    'вложенный не в составе',
    () => {
      const inner = brokenProcess({ b: stage() }, 'inner');
      return appOf([
        brokenProcess({
          a: stage({
            nested: {
              process: inner,
              outcomes: { done: { to: 'a' }, constructor: {} },
            },
          }),
        }),
      ]);
    },
  ],
  [
    'операция чужого модуля',
    () =>
      appOf(
        [brokenProcess({ a: stage({ operations: [CreateTaskUcDef] }) })],
        [UsersModuleDef],
      ),
  ],
  [
    'круг вложенных',
    () => {
      const first = brokenProcess({}, 'first');
      const second = brokenProcess({}, 'second');
      const around = (process: AnyProcessDef) => ({
        a: stage({ nested: { process, outcomes: { done: { to: 'a' } } } }),
      });
      Object.assign(first, { stages: around(second) });
      Object.assign(second, { stages: around(first) });
      return appOf([first, second]);
    },
  ],
];
