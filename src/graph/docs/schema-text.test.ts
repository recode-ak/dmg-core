import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { F } from '../../kernel/fields/fields';
import { toJsonSchema } from '../../kernel/schema/json-schema';
import { SchemaText } from './schema-text';

const HEAD = ['| Поле | Тип | Обязательное | Описание |', '|---|---|---|---|'];

const task = {
  type: 'object',
  required: ['id'],
  properties: {
    id: { type: 'string', format: 'uuid', description: 'Идентификатор' },
    note: { type: 'string' },
  },
};
const TASK_ROWS = [
  '| `id` | string (uuid) | да | Идентификатор |',
  '| `note` | string | нет |  |',
];

const user = {
  type: 'object',
  properties: { name: { type: 'string', description: 'Имя' } },
};
const USER_ROWS = ['| `name` | string | нет | Имя |'];

/** Значение отпечатка держит `field-print.test.ts`. */
const masked = (rows: string[] | undefined) =>
  rows?.map((row) => row.replace(/отпечаток [0-9a-f]{4}/g, 'отпечаток ####'));
const MARK = '(поля — в Def, отпечаток ####)';
const recognizes = (value: unknown) => SchemaText.from(value) !== undefined;
const lines = (value: unknown) => SchemaText.from(value)?.lines();

describe('SchemaText.from: распознанные формы', () => {
  test('объект с properties', () => {
    expect(recognizes(task)).toBe(true);
    expect(recognizes({ type: 'object', properties: {} })).toBe(true);
  });

  test('массив объектов; массив массивов', () => {
    expect(recognizes({ type: 'array', items: task })).toBe(true);
    expect(
      recognizes({
        type: 'array',
        items: { type: 'array', items: task },
      }),
    ).toBe(true);
  });

  test('oneOf и anyOf, если распознан каждый вариант', () => {
    expect(recognizes({ oneOf: [task, user] })).toBe(true);
    expect(recognizes({ anyOf: [task, user] })).toBe(true);
  });

  test('словарь: additionalProperties — схема', () => {
    expect(recognizes({ type: 'object', additionalProperties: task })).toBe(
      true,
    );
  });

  test('массив oneOf и словарь массивов — рекурсивно', () => {
    expect(recognizes({ type: 'array', items: { oneOf: [task, user] } })).toBe(
      true,
    );
    expect(
      recognizes({
        type: 'object',
        additionalProperties: { type: 'array', items: task },
      }),
    ).toBe(true);
  });
});

describe('SchemaText.from: запасной путь', () => {
  test.each([
    ['строка', 'text'],
    ['null', null],
    ['скалярная схема', { type: 'string' }],
    ['пустой объект', {}],
    ['объект без properties', { type: 'object' }],
    ['массив скаляров', { type: 'array', items: { type: 'string' } }],
    ['массив без items', { type: 'array' }],
    ['oneOf с нераспознанным вариантом', { oneOf: [task, { type: 'string' }] }],
    ['пустой oneOf', { oneOf: [] }],
    [
      'словарь со скалярным значением',
      { type: 'object', additionalProperties: { type: 'string' } },
    ],
    [
      'словарь без схемы значения',
      { type: 'object', additionalProperties: true },
    ],
    [
      'варианты рядом с общими properties',
      { type: 'object', properties: task.properties, oneOf: [task, user] },
    ],
  ])('%s', (_name, value) => {
    expect(recognizes(value)).toBe(false);
  });
});

describe('SchemaText.lines: корень', () => {
  test('объект: таблица полей верхнего уровня, обязательность, описание', () => {
    expect(lines(task)).toEqual([...HEAD, ...TASK_ROWS]);
  });

  test('объект без полей — «Полей нет»', () => {
    expect(lines({ type: 'object', properties: {} })).toEqual(['_Полей нет._']);
  });

  test('поле-объект, массив объектов и объединение с объектом: тип с отметкой «поля — в Def», строк вложенных нет', () => {
    const rows = lines({
      type: 'object',
      required: ['owner'],
      properties: {
        owner: { ...user, description: 'Владелец' },
        items: { type: 'array', items: task, description: 'Позиции' },
        ids: { type: 'array', items: { type: 'string' } },
        target: { anyOf: [user, { type: 'null' }] },
        either: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      },
    });
    expect(masked(rows)).toEqual([
      ...HEAD,
      `| \`owner\` | object ${MARK} | да | Владелец |`,
      `| \`items\` | object[] ${MARK} | нет | Позиции |`,
      '| `ids` | string[] | нет |  |',
      `| \`target\` | object \\| null ${MARK} | нет |  |`,
      '| `either` | string \\| null | нет |  |',
    ]);
  });

  test('массив объектов: «Массив:», пустая строка, таблица элемента', () => {
    expect(lines({ type: 'array', items: task })).toEqual([
      'Массив:',
      '',
      ...HEAD,
      ...TASK_ROWS,
    ]);
  });

  test('oneOf: «Вариант N:» с таблицей, блоки через пустую строку; anyOf — так же', () => {
    const expected = [
      'Вариант 1:',
      '',
      ...HEAD,
      ...TASK_ROWS,
      '',
      'Вариант 2:',
      '',
      ...HEAD,
      ...USER_ROWS,
    ];
    expect(lines({ oneOf: [task, user] })).toEqual(expected);
    expect(lines({ anyOf: [task, user] })).toEqual(expected);
  });

  test('словарь: «Словарь по ключу:», пустая строка, значение', () => {
    expect(lines({ type: 'object', additionalProperties: task })).toEqual([
      'Словарь по ключу:',
      '',
      ...HEAD,
      ...TASK_ROWS,
    ]);
  });

  test('массив oneOf — рекурсивно: «Массив:», затем варианты', () => {
    expect(lines({ type: 'array', items: { oneOf: [task, user] } })).toEqual([
      'Массив:',
      '',
      'Вариант 1:',
      '',
      ...HEAD,
      ...TASK_ROWS,
      '',
      'Вариант 2:',
      '',
      ...HEAD,
      ...USER_ROWS,
    ]);
  });
});

describe('SchemaText.summary: «поле: тип» для строки таблицы', () => {
  test('поля верхнего уровня по порядку, тип с format и []', () => {
    expect(
      SchemaText.summary({
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          tags: { type: 'array', items: { type: 'string' } },
          n: { type: 'integer' },
        },
      }),
    ).toEqual(['id: string (uuid)', 'tags: string[]', 'n: integer']);
  });

  test('не объект с полями — undefined', () => {
    expect(
      SchemaText.summary({ type: 'array', items: { type: 'string' } }),
    ).toBeUndefined();
    expect(SchemaText.summary('text')).toBeUndefined();
  });
});

describe('SchemaText: метки полей (D-125)', () => {
  const MARKED_HEAD = [
    '| Поле | Тип | Обязательное | Описание | Метка |',
    '|---|---|---|---|---|',
  ];
  const SERVICE_NOTE =
    'Служебные поля (нужны приложению, предмет не описывают):';

  /** Таблица строится из настоящего `toJsonSchema`: закрепляет цепочку `F.*` → показ. */
  const linesOf = (schema: v.GenericSchema) => lines(toJsonSchema(schema));

  test('колонка «Метка» последняя; подраздел служебных — отдельной таблицей', () => {
    const schema = v.object({
      title: F.sensitive(F.string('Название')),
      token: F.secret(F.string('Токен')),
      sessions: v.optional(
        v.array(v.object({ sent: F.service(F.int('Отправлено')) })),
      ),
      sent: F.service(F.int('Отправлено напоминаний')),
    });
    expect(masked(linesOf(schema))).toEqual([
      ...MARKED_HEAD,
      '| `title` | string | да | Название | чувствительное |',
      '| `token` | string | да | Токен | секрет |',
      `| \`sessions\` | object[] ${MARK} | нет |  | внутри: служебное |`,
      '',
      SERVICE_NOTE,
      '',
      ...MARKED_HEAD,
      '| `sent` | integer | да | Отправлено напоминаний |  |',
    ]);
  });

  test('без меток — прежний заголовок из четырёх колонок и нет подраздела', () => {
    const result = linesOf(
      v.object({ id: F.uuid('записи'), n: F.int('Счётчик') }),
    );
    expect(result?.slice(0, 2)).toEqual(HEAD);
    expect(result?.join('\n')).not.toContain('Метка');
    expect(result?.join('\n')).not.toContain('Служебные');
  });

  test('все поля служебные — основной таблицы нет, только подраздел', () => {
    expect(linesOf(v.object({ n: F.service(F.int('Счётчик')) }))).toEqual([
      SERVICE_NOTE,
      '',
      ...MARKED_HEAD,
      '| `n` | integer | да | Счётчик |  |',
    ]);
  });

  test('служебное и чувствительное сразу — в подразделе, с меткой «чувствительное»', () => {
    const schema = v.object({
      id: F.string('Ключ'),
      hash: F.service(F.sensitive(F.string('Хэш'))),
    });
    expect(linesOf(schema)).toEqual([
      ...MARKED_HEAD,
      '| `id` | string | да | Ключ |  |',
      '',
      SERVICE_NOTE,
      '',
      ...MARKED_HEAD,
      '| `hash` | string | да | Хэш | чувствительное |',
    ]);
  });

  test('nullable/nullish: метка поля под обёрткой — метка самого поля', () => {
    const schema = v.object({
      key: v.nullish(F.sensitive(F.string('Ключ'))),
      sent: v.nullable(F.service(F.int('Отправлено'))),
    });
    expect(linesOf(schema)).toEqual([
      ...MARKED_HEAD,
      '| `key` | string \\| null | нет |  | чувствительное |',
      '',
      SERVICE_NOTE,
      '',
      ...MARKED_HEAD,
      '| `sent` | integer \\| null | да |  |  |',
    ]);
  });

  test('объединение объектов: у каждого варианта своя раскладка', () => {
    const schema = v.union([
      v.object({ a: F.service(F.int('Счётчик')), b: F.string('Имя') }),
      v.object({ c: F.string('Код') }),
    ]);
    expect(linesOf(schema)).toEqual([
      'Вариант 1:',
      '',
      ...MARKED_HEAD,
      '| `b` | string | да | Имя |  |',
      '',
      SERVICE_NOTE,
      '',
      ...MARKED_HEAD,
      '| `a` | integer | да | Счётчик |  |',
      '',
      'Вариант 2:',
      '',
      ...HEAD,
      '| `c` | string | да | Код |',
    ]);
  });

  test('строка таблицы узлов (summary) метки не показывает', () => {
    const json = toJsonSchema(
      v.object({
        t: F.sensitive(F.string('Название')),
        n: F.service(F.int('Счётчик')),
      }),
    );
    expect(SchemaText.summary(json)).toEqual(['t: string', 'n: integer']);
  });
});

describe('SchemaText: незнакомые поля (К10)', () => {
  const STRICT = 'Незнакомые поля — отказ.';
  const linesOf = (schema: v.GenericSchema) => lines(toJsonSchema(schema));
  const a = F.string('А');
  const ROWS = [...HEAD, '| `a` | string | да | А |'];

  test('строгий объект: строка под таблицей', () => {
    expect(linesOf(v.strictObject({ a }))).toEqual([...ROWS, '', STRICT]);
  });

  test.each<[string, v.GenericSchema]>([
    ['object', v.object({ a })],
    ['looseObject', v.looseObject({ a })],
    ['objectWithRest со схемой', v.objectWithRest({ a }, v.string())],
    // `not` здесь исключает одно значение: прочие незнакомые поля принимаются.
    [
      'objectWithRest(notValue)',
      v.objectWithRest({ a }, v.pipe(v.string(), v.notValue('x'))),
    ],
    [
      'objectWithRest(notValues)',
      v.objectWithRest({ a }, v.pipe(v.string(), v.notValues(['x', 'y']))),
    ],
  ])('%s: строки нет', (_name, schema) => {
    expect(linesOf(schema)).toEqual(ROWS);
  });

  test('objectWithRest(v.never()) отвергает так же', () => {
    expect(linesOf(v.objectWithRest({ a }, v.never()))).toEqual([
      ...ROWS,
      '',
      STRICT,
    ]);
  });

  test('пустой строгий объект', () => {
    expect(linesOf(v.strictObject({}))).toEqual(['_Полей нет._', '', STRICT]);
  });

  test('служебная таблица: строка последняя', () => {
    const rows = linesOf(v.strictObject({ a, n: F.service(F.int('Н')) }));
    expect(rows?.slice(-3)).toEqual([
      '| `n` | integer | да | Н |  |',
      '',
      STRICT,
    ]);
    expect(rows?.filter((row) => row === STRICT)).toHaveLength(1);
  });

  test('варианты: у строгого строка есть, у соседнего нет', () => {
    expect(linesOf(v.union([v.strictObject({ a }), v.object({ a })]))).toEqual([
      'Вариант 1:',
      '',
      ...ROWS,
      '',
      STRICT,
      '',
      'Вариант 2:',
      '',
      ...ROWS,
    ]);
  });

  test('массив и словарь строгих объектов: строка под таблицей элемента', () => {
    expect(linesOf(v.array(v.strictObject({ a })))).toEqual([
      'Массив:',
      '',
      ...ROWS,
      '',
      STRICT,
    ]);
    expect(linesOf(v.record(v.string(), v.strictObject({ a })))).toEqual([
      'Словарь по ключу:',
      '',
      ...ROWS,
      '',
      STRICT,
    ]);
  });

  test('строгое только внутри поля: строки нет, меняется отметка', () => {
    const strict = linesOf(v.object({ b: v.strictObject({ a }) }));
    const loose = linesOf(v.object({ b: v.object({ a }) }));
    expect(strict).not.toContain(STRICT);
    expect(masked(strict)).toEqual(masked(loose));
    expect(strict).not.toEqual(loose);
  });
});

describe('SchemaText.summary: отметка вложенных полей (К12)', () => {
  const json = toJsonSchema(
    v.strictObject({
      items: v.pipe(
        v.array(v.object({ n: F.int('Н') })),
        v.description('Позиции'),
      ),
      history: v.tuple([v.object({ n: F.int('Н') })]),
      id: F.string('Ключ'),
    }),
  );

  test('в «поле: тип» — та же отметка, что в таблице; строгость не пишется', () => {
    expect(masked(SchemaText.summary(json))).toEqual([
      `items: object[] ${MARK}`,
      `history: array ${MARK}`,
      'id: string',
    ]);
  });

  test('с описаниями — отметка до описания', () => {
    expect(masked(SchemaText.summary(json, true))).toEqual([
      `items: object[] ${MARK} — Позиции`,
      `history: array ${MARK}`,
      'id: string — Ключ',
    ]);
  });
});
