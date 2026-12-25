import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { F } from '#core/kernel/fields/fields';
import { FittingInput } from './fitting-input';

// Вход операции с `F.secret` для лога (R-115): пишется только то, что схема
// узнала и приняла. Помеченное здесь не трогается — его скрывает маска.

const LEAK = 'секрет-не-туда';
const HIDDEN = '[redacted]';
const Secret = F.secret(v.string());
const Url = v.pipe(v.string(), v.url());

/** Поле `f` рядом с секретом: схема, поданное, что останется в записи. */
type Row = [string, v.GenericSchema, unknown, unknown];

const Item = v.object({ id: v.number(), name: v.optional(v.string()) });
const Shape = v.variant('kind', [
  v.object({ kind: v.literal('a'), size: v.number() }),
  v.object({ kind: v.literal('b'), note: v.string() }),
]);

const HIDES: Row[] = [
  ['текст вместо числа', v.number(), LEAK, HIDDEN],
  ['не из списка', v.picklist(['a', 'b']), LEAK, HIDDEN],
  ['проверка pipe не прошла', Url, LEAK, HIDDEN],
  ['обёртка: негодное под optional', v.optional(Url), LEAK, HIDDEN],
  ['объект вместо текста', v.string(), { x: LEAK }, HIDDEN],
  ['список вместо текста', v.string(), [LEAK], HIDDEN],
  ['текст вместо объекта', Item, LEAK, HIDDEN],
  ['список вместо объекта', Item, [LEAK], HIDDEN],
  ['объект вместо списка', v.array(v.string()), { x: LEAK }, HIDDEN],
  ['объект вместо кортежа', v.tuple([v.string()]), { x: LEAK }, HIDDEN],
  ['список вместо record', v.record(v.string(), Url), [LEAK], HIDDEN],
  ['незнакомое во вложенном', Item, { id: 1, x: LEAK }, { id: 1, x: HIDDEN }],
  [
    'незнакомое под optional и pipe',
    v.optional(
      v.pipe(
        Item,
        v.check(() => true),
      ),
    ),
    { id: 1, x: LEAK },
    { id: 1, x: HIDDEN },
  ],
  [
    'незнакомое у loose_object: схема пускает, но не знает',
    v.looseObject({ id: v.number() }),
    { id: 1, x: LEAK },
    { id: 1, x: HIDDEN },
  ],
  [
    'object_with_rest: негодное для rest',
    v.objectWithRest({ id: v.number() }, v.number()),
    { id: 1, x: LEAK, y: 2 },
    { id: 1, x: HIDDEN, y: 2 },
  ],
  [
    'элемент списка: негодное и незнакомое',
    v.array(Item),
    [{ id: LEAK }, { id: 2, x: LEAK }, LEAK],
    [{ id: HIDDEN }, { id: 2, x: HIDDEN }, HIDDEN],
  ],
  [
    'кортеж: негодное и сверх схемы',
    v.tuple([v.number(), v.number()]),
    [1, LEAK, LEAK],
    [1, HIDDEN, HIDDEN],
  ],
  [
    'кортеж с rest',
    v.tupleWithRest([v.number()], v.number()),
    [1, 2, LEAK],
    [1, 2, HIDDEN],
  ],
  [
    'record: негодное значение',
    v.record(v.string(), Url),
    { a: LEAK, b: 'https://a.kz' },
    { a: HIDDEN, b: 'https://a.kz' },
  ],
  [
    'record: негодный ключ',
    v.record(v.picklist(['a', 'b']), v.number()),
    { [LEAK]: 1 },
    HIDDEN,
  ],
  ['variant: ветки нет', Shape, { kind: LEAK }, HIDDEN],
  [
    'variant: проверка ключа бросила',
    v.variant('kind', [
      v.object({
        kind: v.pipe(
          v.literal('a'),
          v.check((k) => {
            throw new Error(k);
          }),
        ),
      }),
    ]),
    { kind: 'a', x: LEAK },
    HIDDEN,
  ],
  [
    'variant: поле чужой ветки',
    Shape,
    { kind: 'a', size: 1, note: LEAK },
    { kind: 'a', size: 1, note: HIDDEN },
  ],
  ['union: ни один вариант', v.union([v.number(), Item]), { id: LEAK }, HIDDEN],
  [
    'union: незнакомое в подошедшем варианте',
    v.union([v.number(), Item]),
    { id: 1, x: LEAK },
    { id: 1, x: HIDDEN },
  ],
  [
    'pipe: форму даёт хвостовая схема',
    v.pipe(v.unknown(), Item),
    { id: 1, x: LEAK },
    { id: 1, x: HIDDEN },
  ],
  [
    'pipe без формы: проверка объекта не прошла',
    v.pipe(
      v.unknown(),
      v.check(() => false),
    ),
    { x: LEAK },
    HIDDEN,
  ],
  [
    'текст подошёл варианту union, но не проверке над ним',
    v.pipe(
      v.union([v.string(), Item]),
      v.check(() => false),
    ),
    LEAK,
    HIDDEN,
  ],
  [
    'проверка бросила',
    v.pipe(
      v.string(),
      v.check((s) => {
        throw new Error(s);
      }),
    ),
    LEAK,
    HIDDEN,
  ],
];

const KEEPS: Row[] = [
  ['число', v.number(), 5, 5],
  ['текст: схема принимает любой', v.string(), 'заметка', 'заметка'],
  ['null на месте текста', v.string(), null, null],
  ['undefined', v.string(), undefined, undefined],
  ['объект с пропущенным полем', Item, { name: 'x' }, { name: 'x' }],
  ['список', v.array(v.number()), [1, 2], [1, 2]],
  ['record', v.record(v.string(), v.number()), { a: 1 }, { a: 1 }],
  ['variant', Shape, { kind: 'b', note: 'x' }, { kind: 'b', note: 'x' }],
  ['union', v.union([v.number(), Item]), { id: 1 }, { id: 1 }],
  ['unknown', v.unknown(), { any: [1] }, { any: [1] }],
  [
    'transform: сверяется поданное, а не итог',
    v.pipe(
      v.string(),
      v.transform((s) => s.length),
    ),
    'abc',
    'abc',
  ],
  [
    'схема после transform подано не описывает',
    v.pipe(
      v.unknown(),
      v.transform(() => ({ id: 1 })),
      Item,
    ),
    { raw: 1 },
    { raw: 1 },
  ],
  [
    'то же, transform внутри первой схемы',
    v.pipe(
      v.pipe(
        v.unknown(),
        v.transform(() => ({ id: 1 })),
      ),
      Item,
    ),
    { raw: 1 },
    { raw: 1 },
  ],
  [
    'поля годны, проверка объекта целиком — нет',
    v.pipe(
      Item,
      v.check(() => false),
    ),
    { id: 1 },
    { id: 1 },
  ],
];

const input = (schema: v.GenericSchema) =>
  v.object({ f: schema, token: Secret });

describe('FittingInput.of — неузнанное и негодное скрыто, имя поля остаётся', () => {
  test.each(HIDES)('%s', (_name, schema, given, seen) => {
    expect(FittingInput.of(input(schema), { f: given })).toEqual({ f: seen });
  });

  test('незнакомое поле входа, объект целиком', () => {
    const given = { txt: { a: LEAK }, f: 1 };
    expect(FittingInput.of(input(v.number()), given)).toEqual({
      txt: HIDDEN,
      f: 1,
    });
  });

  test('вход не объект — скрыт целиком', () => {
    expect(FittingInput.of(input(v.number()), LEAK)).toBe(HIDDEN);
  });

  test('ключ __proto__ — обычное незнакомое поле', () => {
    const given = JSON.parse(`{"__proto__":"${LEAK}","f":1}`);
    const out = JSON.stringify(FittingInput.of(input(v.number()), given));
    expect(out).toBe(`{"__proto__":"${HIDDEN}","f":1}`);
  });
});

describe('FittingInput.of — годное как есть', () => {
  test.each(KEEPS)('%s', (_name, schema, given, seen) => {
    expect(FittingInput.of(input(schema), { f: given })).toEqual({ f: seen });
  });

  test('помеченное не трогает: его скрывает маска', () => {
    const given = { f: 1, token: 42 };
    expect(FittingInput.of(input(v.number()), given)).toEqual(given);
  });

  test('исходное значение не меняется', () => {
    const given = { f: [LEAK], txt: LEAK };
    FittingInput.of(input(v.array(v.number())), given);
    expect(given).toEqual({ f: [LEAK], txt: LEAK });
  });
});
