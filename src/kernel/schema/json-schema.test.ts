import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { F } from '../fields/fields';
import { type JsonSchema, toJsonSchema } from './json-schema';

// Проверки-уточнения не попадают в JSON Schema (D-115): она описывает форму
// входа, уточнения проверяет сервер разбором схемы. Остальное непереводимое
// по-прежнему бросает (граница MAN-03).

const Fields = { a: v.number(), b: v.number() } as const;

const CASES: ReadonlyArray<
  readonly [string, v.GenericSchema, v.GenericSchema]
> = [
  [
    'v.check на объекте',
    v.pipe(
      v.object(Fields),
      v.check((x) => x.a < x.b),
    ),
    v.object(Fields),
  ],
  [
    'v.forward(v.partialCheck(...))',
    v.pipe(
      v.object(Fields),
      v.forward(
        v.partialCheck([['a'], ['b']], (x) => x.a < x.b),
        ['b'],
      ),
    ),
    v.object(Fields),
  ],
  [
    'v.rawCheck',
    v.pipe(
      v.object(Fields),
      v.rawCheck(({ dataset, addIssue }) => {
        if (dataset.typed && dataset.value.a > dataset.value.b) addIssue();
      }),
    ),
    v.object(Fields),
  ],
  [
    'v.checkItems на массиве',
    v.pipe(
      v.array(v.number()),
      v.checkItems((n) => n > 0),
    ),
    v.array(v.number()),
  ],
  [
    'v.check на поле',
    v.object({
      a: v.pipe(
        v.number(),
        v.check((n) => n > 0),
      ),
    }),
    v.object({ a: v.number() }),
  ],
];

describe('toJsonSchema — проверки-уточнения (D-115)', () => {
  test.each(CASES)(
    '%s: JSON Schema равна схеме без проверки',
    (_, schema, bare) => {
      expect(toJsonSchema(schema)).toEqual(toJsonSchema(bare));
    },
  );

  test('v.custom бросает, как раньше (граница MAN-03)', () => {
    expect(() =>
      toJsonSchema(v.object({ x: v.custom<string>(() => true) })),
    ).toThrow();
  });
});

// Смысл поля (D-119): подпись → `title`, подсказка → `hint`, пример →
// `examples: [example]`. `hint` переносит конвертер ≥ 1.8.0 — тест на
// установленной версии защищает от отката peer.

const MEANING = { label: 'Название', hint: 'Коротко', example: 'Купить' };

function property(schema: v.GenericSchema): JsonSchema {
  const prop = toJsonSchema(v.object({ a: schema })).properties?.a;
  if (typeof prop !== 'object') throw new Error('свойство a — не объект');
  return prop;
}

describe('toJsonSchema — смысл поля (D-119)', () => {
  test('свойство несёт title, hint, examples из одного значения и description', () => {
    // `hint` — ключ сверх типа `JsonSchema`: сравнение с `object`.
    expect(property(F.string('Описание', MEANING))).toEqual<object>({
      type: 'string',
      minLength: 1,
      description: 'Описание',
      title: 'Название',
      hint: 'Коротко',
      examples: ['Купить'],
    });
  });

  test('только заданные ключи смысла попадают в JSON Schema', () => {
    const prop = property(F.string('Описание', { hint: 'Коротко' }));
    expect(prop).toMatchObject({ hint: 'Коротко' });
    expect(prop).not.toHaveProperty('title');
    expect(prop).not.toHaveProperty('examples');
    expect(prop).not.toHaveProperty('example');
  });

  test('числовой и логический пример — тоже examples из одного значения', () => {
    expect(property(F.int('Порядок', { example: 0 }))).toMatchObject({
      examples: [0],
    });
    expect(property(F.boolean('Готово', { example: false }))).toMatchObject({
      examples: [false],
    });
  });

  test.each([
    [
      'F.string',
      F.string('x'),
      v.pipe(v.string(), v.nonEmpty(), v.description('x')),
    ],
    ['F.int', F.int('x'), v.pipe(v.number(), v.integer(), v.description('x'))],
    ['F.boolean', F.boolean('x'), v.pipe(v.boolean(), v.description('x'))],
    [
      'F.uuid',
      F.uuid('x'),
      v.pipe(v.string(), v.uuid(), v.description('Идентификатор x')),
    ],
    [
      'F.timestamp',
      F.timestamp('x'),
      v.pipe(v.number(), v.integer(), v.minValue(0), v.description('Время x')),
    ],
    [
      'F.picklist',
      F.picklist(['a', 'b'], 'x'),
      v.pipe(v.picklist(['a', 'b']), v.description('x')),
    ],
  ] as const)('%s без смысла: JSON Schema прежняя', (_, field, before) => {
    expect(property(field)).toEqual(property(before));
  });

  test('уточнение входа: examples из одного, внешнего значения; title и hint внешние', () => {
    const entity = F.string('Название', {
      label: 'Из сущности',
      hint: 'Подсказка сущности',
      example: 'A',
    });
    const input = F.meaning(entity, {
      label: 'Из входа',
      hint: 'Подсказка входа',
      example: 'B',
    });
    const prop = property(input);
    expect(prop).toMatchObject({
      title: 'Из входа',
      hint: 'Подсказка входа',
      examples: ['B'],
    });
    expect(prop).not.toHaveProperty('example');
  });

  test('унаследованный title остаётся, если во внешнем слое его нет', () => {
    const entity = F.string('Название', {
      label: 'Из сущности',
      hint: 'Подсказка сущности',
      example: 'A',
    });
    expect(
      property(F.meaning(entity, { hint: 'Пусто — убрать' })),
    ).toMatchObject({
      title: 'Из сущности',
      hint: 'Пусто — убрать',
      examples: ['A'],
    });
  });

  test('v.nullish: смысл внешнего слоя наверху, внутреннего — в anyOf[0]', () => {
    const inner = F.string('Внутр', {
      label: 'Внутренняя',
      hint: 'H1',
      example: 'E1',
    });
    const field = F.meaning(v.pipe(v.nullish(inner), v.description('Внеш')), {
      label: 'Внешняя',
      hint: 'H2',
      example: 'E2',
    });
    const prop = property(field);
    expect(prop).toMatchObject({
      title: 'Внешняя',
      hint: 'H2',
      examples: ['E2'],
    });
    expect(prop.anyOf?.[0]).toMatchObject({
      title: 'Внутренняя',
      hint: 'H1',
      examples: ['E1'],
    });
  });

  test('v.optional: один уровень, слои сливаются, внешние ключи выигрывают', () => {
    const inner = F.string('Внутр', {
      label: 'Внутренняя',
      hint: 'H1',
      example: 'E1',
    });
    const field = F.meaning(v.pipe(v.optional(inner), v.description('Внеш')), {
      label: 'Внешняя',
      example: 'E2',
    });
    const prop = property(field);
    expect(prop).toMatchObject({
      title: 'Внешняя',
      hint: 'H1',
      examples: ['E2'],
    });
    expect(prop).not.toHaveProperty('anyOf');
  });

  test('метка до transform попадает в JSON Schema, после — нет', () => {
    const trim = (s: string) => s.trim();
    const before = F.meaning(v.pipe(v.string(), v.description('x')), MEANING);
    const after = F.meaning(
      v.pipe(v.string(), v.description('x'), v.transform(trim)),
      MEANING,
    );
    expect(property(v.pipe(before, v.transform(trim)))).toMatchObject({
      title: 'Название',
      hint: 'Коротко',
      examples: ['Купить'],
    });
    const prop = property(after);
    expect(prop).not.toHaveProperty('title');
    expect(prop).not.toHaveProperty('hint');
    expect(prop).not.toHaveProperty('examples');
  });
});
