import { describe, expect, expectTypeOf, it } from 'bun:test';
import { Def } from '#core/kernel/def/def';
import {
  GetUserUcDef,
  ListTasksUcDef,
  TodoModuleDef,
} from '../contracts/contracts.fixture';
import { type AnyProcessDef, ProcessDef } from './process-def';

const texts = { label: 'Этап', description: 'Что происходит.' };

const base = {
  name: 'p',
  label: 'Путь',
  description: 'Путь людей.',
  actors: { owner: 'Владелец', program: 'Программа' },
  outcomes: { done: 'Готово' },
} as const;

const stage = { ...texts, who: ['owner'] } as const;
const ok = {
  ...stage,
  operations: [GetUserUcDef],
  next: [{ when: 'да', outcome: 'done' }],
} as const;

const Inner = ProcessDef.define({
  ...base,
  name: 'inner',
  outcomes: { full: 'Полностью', dropped: 'Брошено' },
  stages: {
    a: {
      ...stage,
      operations: [ListTasksUcDef],
      next: [
        { when: 'всё', outcome: 'full' },
        { when: 'не всё', outcome: 'dropped' },
      ],
    },
  },
});

const Path = ProcessDef.define({
  ...base,
  stages: {
    talk: {
      label: 'Договаривается',
      description: 'Вне программы.',
      who: ['owner', 'program'],
      outside: true,
      next: [{ when: 'согласен', to: 'work' }],
    },
    work: {
      label: 'В работе',
      description: 'Делают задачу.',
      who: ['owner'],
      operations: [GetUserUcDef, ListTasksUcDef],
      nested: {
        process: Inner,
        outcomes: { full: { outcome: 'done' }, dropped: { to: 'talk' } },
      },
      next: [
        { when: 'ещё раз', to: 'work' },
        { when: 'готово', outcome: 'done' },
      ],
    },
  },
});

describe('ProcessDef', () => {
  it('вид process: наследник Def, литералы имени и исходов сохраняются', () => {
    expect(Inner).toBeInstanceOf(ProcessDef);
    expect(Inner).toBeInstanceOf(Def);
    expect(Inner.dmg).toBe('process');
    expectTypeOf(Inner.name).toEqualTypeOf<'inner'>();
    expectTypeOf(Inner.outcomes).toEqualTypeOf<{
      readonly full: string;
      readonly dropped: string;
    }>();
  });

  it('этап только с операциями: next — [], outside — false, nested нет', () => {
    const def = ProcessDef.define({
      ...base,
      stages: { a: { ...stage, operations: [GetUserUcDef] } },
    });
    const a = def.stages.a!;
    expect(a.next).toEqual([]);
    expect(a.outside).toBe(false);
    expect('nested' in a).toBe(false);
    expect(a.operations).toHaveLength(1);
    expect(a.operations[0]).toBe(GetUserUcDef);
    expect(Path.stages.talk!.operations).toEqual([]);
    expect(Path.stages.work!.nested?.process).toBe(Inner);
  });

  it('normalize() — форма целиком и порядок ключей', () => {
    const form = Path.normalize();
    expect(form).toEqual({
      dmg: 'process',
      name: 'p',
      label: 'Путь',
      description: 'Путь людей.',
      visible: false,
      outcomes: [{ name: 'done', label: 'Готово' }],
      stages: [
        {
          name: 'talk',
          label: 'Договаривается',
          description: 'Вне программы.',
          who: [
            { name: 'owner', label: 'Владелец' },
            { name: 'program', label: 'Программа' },
          ],
          outside: true,
          operations: [],
          next: [{ when: 'согласен', to: 'work' }],
          nested: [],
        },
        {
          name: 'work',
          label: 'В работе',
          description: 'Делают задачу.',
          who: [{ name: 'owner', label: 'Владелец' }],
          outside: false,
          operations: ['getUser', 'listTasks'],
          next: [
            { when: 'ещё раз', to: 'work' },
            { when: 'готово', outcome: 'done' },
          ],
          nested: [
            {
              process: 'inner',
              outcomes: [
                { name: 'full', outcome: 'done' },
                { name: 'dropped', to: 'talk' },
              ],
            },
          ],
        },
      ],
    });
    expect(Object.keys(form)).toEqual([
      'dmg',
      'name',
      'label',
      'description',
      'visible',
      'outcomes',
      'stages',
    ]);
    expect(Object.keys(form.stages[1]!)).toEqual([
      'name',
      'label',
      'description',
      'who',
      'outside',
      'operations',
      'next',
      'nested',
    ]);
  });

  it('normalize() этапа без вложенного — nested: []', () => {
    expect(Inner.normalize().stages[0]!.nested).toEqual([]);
  });

  it('normalize() собирает переходы и цели по полям, а не как написал автор', () => {
    const extra = { to: 'a', when: 'назад', by: 'x' } as const;
    const target = { to: 'a', by: 'x' } as const;
    const def = ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          nested: {
            process: Inner,
            outcomes: {
              full: { outcome: 'done', to: undefined },
              dropped: target,
            },
          },
          next: [{ outcome: 'done', to: undefined, when: 'да' }, extra],
        },
      },
    });
    const form = def.normalize().stages[0]!;
    const outcomes = form.nested[0]!.outcomes;
    expect(form.next).toStrictEqual([
      { when: 'да', outcome: 'done' },
      { when: 'назад', to: 'a' },
    ]);
    expect(form.next.map((t) => Object.keys(t))).toEqual([
      ['when', 'outcome'],
      ['when', 'to'],
    ]);
    expect(outcomes).toStrictEqual([
      { name: 'full', outcome: 'done' },
      { name: 'dropped', to: 'a' },
    ]);
    expect(outcomes.map((t) => Object.keys(t))).toEqual([
      ['name', 'outcome'],
      ['name', 'to'],
    ]);
  });

  it('законное компилируется: повтор себя, один nested, outside, AnyProcessDef', () => {
    const def: AnyProcessDef = ProcessDef.define({
      ...base,
      visible: true,
      stages: {
        repeat: {
          ...stage,
          operations: [GetUserUcDef],
          next: [{ when: 'ещё', to: 'repeat' }],
        },
        nestedOnly: {
          ...stage,
          nested: {
            process: Inner,
            outcomes: { full: { outcome: 'done' }, dropped: { to: 'repeat' } },
          },
        },
        both: {
          ...stage,
          operations: [GetUserUcDef],
          nested: {
            process: Inner,
            outcomes: { full: { to: 'both' }, dropped: { to: 'out' } },
          },
        },
        out: { ...stage, outside: true },
      },
    });
    expect(Object.keys(def.stages)).toEqual([
      'repeat',
      'nestedOnly',
      'both',
      'out',
    ]);
    expect(def.visible).toBe(true);
  });

  it('типы: опечатка в to, outcome, who и цели вложенного', () => {
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          operations: [GetUserUcDef],
          // @ts-expect-error этапа aa нет
          next: [{ when: 'да', to: 'aa' }],
        },
      },
    });
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          operations: [GetUserUcDef],
          // @ts-expect-error исхода don нет
          next: [{ when: 'да', outcome: 'don' }],
        },
      },
    });
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...texts,
          // @ts-expect-error участника ownr нет
          who: ['ownr'],
          operations: [GetUserUcDef],
        },
      },
    });
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          nested: {
            process: Inner,
            outcomes: {
              full: { to: 'a' },
              // @ts-expect-error этапа zz нет
              dropped: { to: 'zz' },
            },
          },
        },
      },
    });
  });

  it('типы: конструктор закрыт — new обошёл бы типы define', () => {
    // @ts-expect-error конструктор protected
    new ProcessDef({ ...base, stages: { a: ok } });
  });

  it('типы: неизвестное поле у процесса и этапа', () => {
    ProcessDef.define({
      ...base,
      // @ts-expect-error у процесса нет start
      start: 'a',
      stages: { a: ok },
    });
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          operations: [GetUserUcDef],
          // @ts-expect-error опечатка рядом с operations
          operaitons: [GetUserUcDef],
        },
      },
    });
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          // @ts-expect-error опечатка вместо operations
          operaitons: [GetUserUcDef],
        },
      },
    });
  });

  it('типы: пустой этап, nested без label, пустые operations и who', () => {
    ProcessDef.define({
      ...base,
      stages: {
        // @ts-expect-error ни операций, ни вложенного, ни outside
        a: { ...stage },
      },
    });
    ProcessDef.define({
      ...base,
      stages: {
        // @ts-expect-error этап из одного nested без label
        a: {
          description: 'О',
          who: ['owner'],
          nested: {
            process: Inner,
            outcomes: { full: { to: 'a' }, dropped: { to: 'a' } },
          },
        },
      },
    });
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          // @ts-expect-error операций ноль
          operations: [],
        },
      },
    });
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...texts,
          // @ts-expect-error участников ноль
          who: [],
          operations: [GetUserUcDef],
        },
      },
    });
  });

  it('типы: outside не сочетается с операциями и вложенным', () => {
    const nested = {
      process: Inner,
      outcomes: { full: { to: 'a' }, dropped: { to: 'a' } },
    } as const;
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          outside: true,
          // @ts-expect-error вне программы — без операций
          operations: [GetUserUcDef],
        },
      },
    });
    ProcessDef.define({
      ...base,
      stages: {
        // @ts-expect-error вне программы — без вложенного
        a: { ...stage, outside: true, nested },
      },
    });
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          // @ts-expect-error outside: false не пишется
          outside: false,
        },
      },
    });
  });

  it('типы: исходы вложенного — все и только они', () => {
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          nested: {
            process: Inner,
            // @ts-expect-error исход dropped забыт
            outcomes: { full: { to: 'a' } },
          },
        },
      },
    });
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          nested: {
            process: Inner,
            outcomes: {
              full: { to: 'a' },
              dropped: { to: 'a' },
              // @ts-expect-error лишний исход
              nope: { to: 'a' },
            },
          },
        },
      },
    });
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          // @ts-expect-error нет outcomes
          nested: { process: Inner },
        },
      },
    });
  });

  it('типы: цель — ровно одно из to и outcome', () => {
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          operations: [GetUserUcDef],
          // @ts-expect-error и to, и outcome
          next: [{ when: 'да', to: 'a', outcome: 'done' }],
        },
      },
    });
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          operations: [GetUserUcDef],
          // @ts-expect-error ни to, ни outcome
          next: [{ when: 'да' }],
        },
      },
    });
  });

  it('типы: операция — не модуль, не процесс и не строка', () => {
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          // @ts-expect-error модуль
          operations: [TodoModuleDef],
        },
      },
    });
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          // @ts-expect-error процесс
          operations: [Inner],
        },
      },
    });
    ProcessDef.define({
      ...base,
      stages: {
        a: {
          ...stage,
          // @ts-expect-error строка
          operations: ['todo/getTask'],
        },
      },
    });
  });

  it('типы: два этапа с одним ключом', () => {
    ProcessDef.define({
      ...base,
      stages: {
        // biome-ignore lint/suspicious/noDuplicateObjectKeys: случай теста
        a: ok,
        // @ts-expect-error ключ этапа дважды
        a: ok,
      },
    });
  });

  it('процесс не вкладывается сам в себя: не компилируется и бросает', () => {
    expect(() => {
      // @ts-expect-error круг: тип не выводится
      const Self = ProcessDef.define({
        ...base,
        stages: {
          a: {
            ...stage,
            nested: {
              // @ts-expect-error обращение до объявления
              // biome-ignore lint/correctness/noInvalidUseBeforeDeclaration: случай теста
              process: Self,
              outcomes: { done: { to: 'a' } },
            },
          },
        },
      });
      return Self;
    }).toThrow(ReferenceError);
  });
});

describe('корень пакета в браузере', () => {
  it('в сборке src/index.ts нет обращения process.', async () => {
    const built = await Bun.build({
      entrypoints: [new URL('../../index.ts', import.meta.url).pathname],
      target: 'browser',
    });
    expect(built.success).toBe(true);
    const code = await built.outputs[0]!.text();
    expect(code).not.toMatch(/(?<![\p{L}\p{N}_$])process\./u);
  });
});
