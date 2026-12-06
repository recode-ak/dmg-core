import { describe, expect, expectTypeOf, test } from 'bun:test';
import * as v from 'valibot';
import { F } from '../fields/fields';
import { FieldMeaning } from './field-meaning';
import type { FieldMeaningJson } from './field-meaning.types';

// Смысл поля в схеме (D-119): `F.*(описание, смысл)` и `F.meaning` пишут,
// `FieldMeaning` читает. Разбор схемы и вид valibot не проверяем (TST-09) —
// только то, что код модуля кладёт в схему и достаёт из неё.

const UUID = '0b6f8a52-3c1e-4d5a-9a43-1f7e2b9c8d10';

const MEANING: FieldMeaningJson = {
  label: 'Название задачи',
  hint: 'Коротко, до 60 символов',
  example: 'Купить молоко',
};

function read(schema: v.GenericSchema): FieldMeaningJson {
  return new FieldMeaning(schema).toJSON();
}

describe('FieldMeaning: запись через F.* и чтение', () => {
  test('F.string со смыслом: чтение отдаёт label, hint, example; описание — прежнее', () => {
    const field = F.string('Название', MEANING);
    expect(read(field)).toEqual(MEANING);
    expect(v.getDescription(field)).toBe('Название');
  });

  test('без второго аргумента смысл пуст', () => {
    expect(read(F.string('Название'))).toEqual({});
  });

  test('схема без метаданных читается как пустой смысл', () => {
    expect(read(v.string())).toEqual({});
  });

  test('читаются только заданные ключи', () => {
    expect(read(F.string('Название', { hint: 'Подсказка' }))).toEqual({
      hint: 'Подсказка',
    });
  });

  test.each([
    ['ноль', F.int('Порядок', { example: 0 }), 0],
    ['false', F.boolean('Выполнена', { example: false }), false],
  ] as const)('пример-%s читается как есть', (_, field, example) => {
    expect(read(field)).toEqual({ example });
  });
});

type Row = {
  readonly build: (meaning?: FieldMeaningJson) => v.GenericSchema;
  readonly example: string | number | boolean;
  readonly valid: unknown;
  readonly invalid: unknown;
};

const FIELDS: ReadonlyArray<readonly [string, Row]> = [
  [
    'F.string',
    {
      build: (m) => F.string('Название', m),
      example: 'Урок',
      valid: 'abc',
      invalid: '',
    },
  ],
  [
    'F.int',
    {
      build: (m) => F.int('Порядок', m),
      example: 3,
      valid: 2,
      invalid: 1.5,
    },
  ],
  [
    'F.boolean',
    {
      build: (m) => F.boolean('Выполнена', m),
      example: true,
      valid: false,
      invalid: 'да',
    },
  ],
  [
    'F.uuid',
    {
      build: (m) => F.uuid('задачи', m),
      example: UUID,
      valid: UUID,
      invalid: 'x',
    },
  ],
  [
    'F.timestamp',
    {
      build: (m) => F.timestamp('создания', m),
      example: '1 марта 2026',
      valid: 1_700_000_000_000,
      invalid: -1,
    },
  ],
  [
    'F.picklist (смысл — третьим)',
    {
      build: (m) => F.picklist(['a', 'b'], 'Статус', m),
      example: 'a',
      valid: 'b',
      invalid: 'c',
    },
  ],
];

describe('смысл у базовых полей F.* (DOM-11)', () => {
  test.each(FIELDS)(
    '%s: смысл читается, разбор и описание не меняются',
    (_, row) => {
      const meaning: FieldMeaningJson = {
        label: 'Подпись',
        hint: 'Подсказка',
        example: row.example,
      };
      const plain = row.build();
      const withMeaning = row.build(meaning);
      expect(read(withMeaning)).toEqual(meaning);
      expect(v.getDescription(withMeaning)).toBe(v.getDescription(plain));
      expect(v.safeParse(withMeaning, row.valid)).toEqual(
        v.safeParse(plain, row.valid),
      );
      expect(v.safeParse(withMeaning, row.invalid).success).toBe(false);
    },
  );
});

describe('F.meaning на произвольной схеме', () => {
  const trim = (s: string) => s.trim();
  const base = v.pipe(v.string(), v.description('Имя'));

  test('метка стоит до transform: смысл читается, разбор и описание прежние', () => {
    const schema = v.pipe(F.meaning(base, MEANING), v.transform(trim));
    expect(read(schema)).toEqual(MEANING);
    expect(v.parse(schema, '  Аня ')).toBe('Аня');
    expect(v.getDescription(F.meaning(base, MEANING))).toBe('Имя');
  });

  test('тип выхода — тип исходной схемы', () => {
    const toLength = v.pipe(
      v.string(),
      v.transform((s) => s.length),
    );
    const schema = F.meaning(toLength, { label: 'Длина' });
    expectTypeOf<v.InferOutput<typeof schema>>().toEqualTypeOf<number>();
    expectTypeOf<v.InferInput<typeof schema>>().toEqualTypeOf<string>();
    expect(v.parse(schema, 'abc')).toBe(3);
  });

  test('метка после transform: смысл всё равно читается (JSON Schema её не видит)', () => {
    const schema = F.meaning(v.pipe(v.string(), v.transform(trim)), MEANING);
    expect(read(schema)).toEqual(MEANING);
  });
});

describe('смысл переживает производные схемы', () => {
  const field = F.string('Название', MEANING);
  const entity = v.object({ title: field, order: F.int('Порядок') });

  const DERIVED: ReadonlyArray<readonly [string, v.GenericSchema]> = [
    ['v.pick', v.pick(entity, ['title']).entries.title],
    ['поле в новом v.object', v.object({ x: entity.entries.title }).entries.x],
    ['v.omit', v.omit(entity, ['order']).entries.title],
    ['v.partial', v.partial(entity).entries.title],
    ['v.optional', v.optional(field)],
    ['v.nullish', v.nullish(field)],
    ['v.nullable', v.nullable(field)],
    ['v.optional(v.nullable)', v.optional(v.nullable(field))],
    [
      'v.pipe(v.nullish(поле), v.description)',
      v.pipe(v.nullish(field), v.description('Название или пусто')),
    ],
  ];

  test.each(DERIVED)('%s', (_, schema) => {
    expect(read(schema)).toEqual(MEANING);
  });
});

describe('слои: внешний побеждает по ключам', () => {
  const entity = F.string('Название', {
    label: 'Название',
    hint: 'Подсказка сущности',
    example: 'Сущность',
  });

  test('внешний слой заменяет заданные ключи', () => {
    const input = F.meaning(entity, { label: 'Новое', hint: 'Новая' });
    expect(read(input)).toEqual({
      label: 'Новое',
      hint: 'Новая',
      example: 'Сущность',
    });
  });

  test('уточнение { hint } не стирает label и example сущности', () => {
    expect(read(F.meaning(entity, { hint: 'Пусто — убрать' }))).toEqual({
      label: 'Название',
      hint: 'Пусто — убрать',
      example: 'Сущность',
    });
  });

  test('уточнение { example } заменяет пример, а не склеивает', () => {
    expect(read(F.meaning(entity, { example: 'Вход' }))).toEqual({
      label: 'Название',
      hint: 'Подсказка сущности',
      example: 'Вход',
    });
  });

  test('два слоя optional/nullish: ключи собираются, внешний выигрывает', () => {
    const inner = F.string('x', { label: 'Внутр', example: 'E' });
    const middle = F.meaning(v.nullish(inner), { label: 'Средний', hint: 'H' });
    const outer = F.meaning(v.optional(middle), { hint: 'Внешняя' });
    expect(read(outer)).toEqual({
      label: 'Средний',
      hint: 'Внешняя',
      example: 'E',
    });
  });

  test('вложенные pipe: слои читаются от внешнего к внутреннему', () => {
    const inner = F.string('x', { label: 'A', hint: 'H' });
    const nested = F.meaning(v.pipe(inner, v.description('Описание')), {
      label: 'B',
    });
    expect(read(nested)).toEqual({ label: 'B', hint: 'H' });
  });

  test('внутри одного pipe по каждому ключу побеждает позднее действие', () => {
    const schema = v.pipe(
      v.string(),
      v.metadata({ title: 'A', hint: 'H' }),
      v.metadata({ title: 'B' }),
    );
    expect(read(schema)).toEqual({ label: 'B', hint: 'H' });
  });
});

describe('чтение отдаёт простые данные', () => {
  test.each([
    ['полный смысл', F.string('x', MEANING)],
    ['только hint', F.string('x', { hint: 'H' })],
    ['без смысла', F.string('x')],
  ] as const)(
    '%s: JSON-обмен без потерь, ключей undefined нет',
    (_, schema) => {
      const json = read(schema);
      expect(JSON.parse(JSON.stringify(json))).toEqual(json);
      expect(Object.values(json)).not.toContain(undefined);
    },
  );

  test('пустая или из пробелов строка в сырых метаданных не читается', () => {
    const schema = v.pipe(
      v.string(),
      v.metadata({ title: '', hint: '   ', example: '  ' }),
    );
    expect(read(schema)).toEqual({});
  });

  test('непустые сырые метаданные читаются под своими именами', () => {
    const schema = v.pipe(
      v.string(),
      v.metadata({ title: 'Подпись', hint: 'Подсказка', example: 'Пример' }),
    );
    expect(read(schema)).toEqual({
      label: 'Подпись',
      hint: 'Подсказка',
      example: 'Пример',
    });
  });

  test('смысл детей объекта, массива и variant на родителя не поднимается', () => {
    const child = F.string('x', MEANING);
    expect(read(v.object({ a: child }))).toEqual({});
    expect(read(v.array(child))).toEqual({});
    expect(
      read(v.variant('kind', [v.object({ kind: v.literal('a'), a: child })])),
    ).toEqual({});
  });
});

describe('запись смысла отказывает', () => {
  const field = F.string('x');

  test.each([
    ['пустой label', { label: '' }, /label/],
    ['label из пробелов', { label: '   ' }, /label/],
    ['пустой hint', { hint: '' }, /hint/],
    ['hint из пробелов', { hint: ' \n ' }, /hint/],
    ['example-строка из пробелов', { example: '  ' }, /example/],
    ['example NaN', { example: Number.NaN }, /example/],
    ['example Infinity', { example: Number.POSITIVE_INFINITY }, /example/],
    ['example -Infinity', { example: Number.NEGATIVE_INFINITY }, /example/],
    ['пустой смысл {}', {}, /пуст|label|hint|example/],
  ] as const)('F.meaning: %s', (_, meaning, message) => {
    expect(() => F.meaning(field, meaning)).toThrow(message);
  });

  test('F.string со смыслом проверяет запись так же', () => {
    expect(() => F.string('x', { label: '' })).toThrow(/label/);
    expect(() => F.string('x', { example: '  ' })).toThrow(/example/);
  });
});
