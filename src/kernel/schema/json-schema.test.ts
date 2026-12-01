import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { toJsonSchema } from './json-schema';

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
