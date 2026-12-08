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

  test('поле-объект, массив объектов и объединение с объектом: тип с пометкой «(поля — в Def)», строк вложенных нет', () => {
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
    expect(rows).toEqual([
      ...HEAD,
      '| `owner` | object (поля — в Def) | да | Владелец |',
      '| `items` | object[] (поля — в Def) | нет | Позиции |',
      '| `ids` | string[] | нет |  |',
      '| `target` | object \\| null (поля — в Def) | нет |  |',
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
    expect(linesOf(schema)).toEqual([
      ...MARKED_HEAD,
      '| `title` | string | да | Название | чувствительное |',
      '| `token` | string | да | Токен | секрет |',
      '| `sessions` | object[] (поля — в Def) | нет |  | внутри: служебное |',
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
