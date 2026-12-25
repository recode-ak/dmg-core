import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { F } from '../fields/fields';
import { IssueText } from './issue-text';

// Текст проблемы валидации (К1–К3, D-86, D-116): русские слова ядра там, где
// автор схемы своего текста не дал; у закрытого поля — всегда слова ядра, без
// введённого, литерала, вариантов и предела-даты. Проблемы берутся из
// настоящего `safeParse`: сам valibot здесь — вход, а не предмет.

/** Все проблемы разбора. */
function issuesOf(schema: v.GenericSchema, value: unknown) {
  const res = v.safeParse(schema, value);
  if (res.success) throw new Error('значение прошло разбор — тест неверен');
  return res.issues;
}

function firstIssue(schema: v.GenericSchema, value: unknown) {
  const [issue] = issuesOf(schema, value);
  if (issue === undefined) throw new Error('проблем нет — тест неверен');
  return issue;
}

/** Путь и текст для человека у первой проблемы. */
function read(schema: v.GenericSchema, value: unknown) {
  const issue = firstIssue(schema, value);
  return [v.getDotPath(issue) ?? '', IssueText.of(schema, issue)];
}

/** Проблема по пути: в схеме их несколько. */
function textAt(schema: v.GenericSchema, value: unknown, path: string) {
  const issue = issuesOf(schema, value).find(
    (i) => (v.getDotPath(i) ?? '') === path,
  );
  if (issue === undefined) throw new Error(`проблемы по пути ${path} нет`);
  return IssueText.of(schema, issue);
}

/** Поле `f` объекта: имя строки, схема поля, поданное, прочитанное. */
type Row = [string, v.GenericSchema, unknown, string];

const uuid = F.uuid('задачи');
const day = F.day('Срок');
const text = F.string('Текст');
const int = F.int('Число');
const flag = F.boolean('Да или нет');
const status = F.picklist(['draft', 'done'], 'Статус');
const min8 = v.pipe(v.string(), v.minLength(8));
const num = v.number();
const email = v.pipe(v.string(), v.email());

const EMPTY = 'Поле не заполнено';
const NO_FIT = 'Значение не подходит';
const UUID = 'Нужен идентификатор записи (uuid)';
const DATE = 'Нужен день в виде ГГГГ-ММ-ДД';
const NO_DAY = 'Такого дня нет в календаре';

const ROWS: Row[] = [
  ['F.uuid "q"', uuid, 'q', UUID],
  ['F.uuid 5', uuid, 5, 'Нужен текст'],
  ['F.uuid null', uuid, null, EMPTY],
  ['F.string ""', text, '', EMPTY],
  ['F.string 5', text, 5, 'Нужен текст'],
  ['F.string null', text, null, EMPTY],
  ['F.string undefined', text, undefined, EMPTY],
  ['F.int "5"', int, '5', 'Нужно число, а не текст'],
  ['F.int 1.5', int, 1.5, 'Нужно целое число'],
  ['F.int true', int, true, 'Нужно число'],
  [
    'F.timestamp "2027"',
    F.timestamp('срока'),
    '2027',
    'Нужно число, а не текст',
  ],
  ['F.timestamp 1.5', F.timestamp('срока'), 1.5, 'Нужно целое число'],
  ['F.timestamp -1', F.timestamp('срока'), -1, 'Нужно число не меньше 0'],
  [
    'F.expectedVersion "1"',
    F.expectedVersion('задачи'),
    '1',
    'Нужно число, а не текст',
  ],
  [
    'F.expectedVersion -1',
    F.expectedVersion('задачи'),
    -1,
    'Нужно число не меньше 0',
  ],
  [
    'F.boolean "true"',
    flag,
    'true',
    'Нужен ответ да/нет (true, false), а не текст',
  ],
  ['F.boolean 1', flag, 1, 'Нужен ответ да/нет (true, false)'],
  ['F.picklist "x"', status, 'x', 'Нужно одно из значений: draft, done'],
  [
    'F.picklist из одного',
    F.picklist(['one'], 'Один'),
    'two',
    'Подходит только значение one',
  ],
  ['F.sensitive(F.string) ""', F.sensitive(text), '', EMPTY],
  ['F.sensitive(F.string) 5', F.sensitive(text), 5, 'Нужен текст'],
  ['F.secret(F.string) ""', F.secret(text), '', EMPTY],
  ['F.secret(F.string) 5', F.secret(text), 5, 'Нужен текст'],
  [
    'F.secret(minLength 8)',
    F.secret(min8),
    'abcd',
    'Символов должно быть не меньше 8',
  ],
  ['F.secret(literal)', F.secret(v.literal('hunter2')), 'z', NO_FIT],
  ['F.sensitive(picklist)', F.sensitive(status), 'z', NO_FIT],
  [
    'F.secret(regex)',
    F.secret(v.pipe(v.string(), v.regex(/^a+$/))),
    'z',
    NO_FIT,
  ],
  ['F.service(F.int) "5"', F.service(int), '5', 'Нужно число, а не текст'],
  ['F.meaning(F.uuid) "q"', F.meaning(uuid, { label: 'Задача' }), 'q', UUID],
  ['вложенный объект: 5', v.object({ a: text }), 5, 'Нужен объект с полями'],
  ['список: "q"', v.array(text), 'q', 'Нужен список, а не текст'],
  ['список: {}', v.array(text), {}, 'Нужен список'],
  [
    'число или да/нет',
    v.union([num, v.boolean()]),
    'z',
    'Подходит число или ответ да/нет (true, false)',
  ],
  [
    'текст или число',
    v.union([v.string(), num]),
    {},
    'Подходит текст или число',
  ],
  [
    'объединение литералов',
    v.union([v.literal('a'), v.literal(2)]),
    'z',
    'Нужно одно из значений: a, 2',
  ],
  ['nullable(number)', v.nullable(num), 'z', 'Нужно число, а не текст'],
  [
    'maxLength(3)',
    v.pipe(v.string(), v.maxLength(3)),
    'abcd',
    'Символов должно быть не больше 3',
  ],
  [
    'minLength(3) ""',
    v.pipe(v.string(), v.minLength(3)),
    '',
    'Символов должно быть не меньше 3',
  ],
  ['minLength(1) ""', v.pipe(v.string(), v.minLength(1)), '', EMPTY],
  [
    'length(4)',
    v.pipe(v.string(), v.length(4)),
    'a',
    'Символов должно быть ровно 4',
  ],
  [
    'список nonEmpty []',
    v.pipe(v.array(text), v.nonEmpty()),
    [],
    'Список пуст: нужно хотя бы одно значение',
  ],
  [
    'список minLength(1) []',
    v.pipe(v.array(text), v.minLength(1)),
    [],
    'Список пуст: нужно хотя бы одно значение',
  ],
  [
    'список minLength(2)',
    v.pipe(v.array(text), v.minLength(2)),
    ['a'],
    'Значений должно быть не меньше 2',
  ],
  [
    'список maxLength(1)',
    v.pipe(v.array(text), v.maxLength(1)),
    ['a', 'b'],
    'Значений должно быть не больше 1',
  ],
  [
    'список length(2)',
    v.pipe(v.array(text), v.length(2)),
    [],
    'Значений должно быть ровно 2',
  ],
  ['maxValue(5)', v.pipe(num, v.maxValue(5)), 9, 'Нужно число не больше 5'],
  ['minValue(1)', v.pipe(num, v.minValue(1)), 0, 'Нужно число не меньше 1'],
  ['gtValue(1)', v.pipe(num, v.gtValue(1)), 1, 'Нужно число больше 1'],
  ['ltValue(5)', v.pipe(num, v.ltValue(5)), 5, 'Нужно число меньше 5'],
  ['safeInteger 1.5', v.pipe(num, v.safeInteger()), 1.5, 'Нужно целое число'],
  [
    'safeInteger 2**60',
    v.pipe(num, v.safeInteger()),
    2 ** 60,
    'Число вне допустимых пределов',
  ],
  [
    'safeInteger -(2**60)',
    v.pipe(num, v.safeInteger()),
    -(2 ** 60),
    'Число вне допустимых пределов',
  ],
  ['isoDate', v.pipe(v.string(), v.isoDate()), '01.06.2027', DATE],
  [
    'предел-день у строки',
    v.pipe(v.string(), v.minValue('2027-01-01')),
    '2026-01-01',
    'Нужен день не раньше 2027-01-01',
  ],
  ['предел-строка, не день', v.pipe(v.string(), v.minValue('b')), 'a', NO_FIT],
  [
    'isoTimestamp',
    v.pipe(v.string(), v.isoTimestamp()),
    '2027',
    'Нужны день и время с поясом, например 2027-06-01T09:00:00Z',
  ],
  ['url', v.pipe(v.string(), v.url()), 'q', 'Нужна ссылка'],
  ['email', email, 'q', 'Нужен адрес электронной почты'],
  ['regex', v.pipe(v.string(), v.regex(/^a+$/)), 'z', NO_FIT],
  [
    'check',
    v.pipe(
      v.string(),
      v.check(() => false),
    ),
    'z',
    NO_FIT,
  ],
  ['multipleOf', v.pipe(num, v.multipleOf(5)), 3, NO_FIT],
  ['startsWith', v.pipe(v.string(), v.startsWith('a')), 'b', NO_FIT],
  ['ip', v.pipe(v.string(), v.ip()), 'q', NO_FIT],
  ['finite', v.pipe(num, v.finite()), Number.POSITIVE_INFINITY, NO_FIT],
  ['v.date', v.date(), 'x', 'Нужна дата, а не текст'],
  ['instance(Date)', v.instance(Date), 5, 'Нужна дата'],
  ['never', v.never(), 1, NO_FIT],
  ['literal(true)', v.literal(true), 'z', 'Подходит только значение true'],
  ['literal(false)', v.literal(false), 'z', 'Подходит только значение false'],
  // Пустые варианты объединения словами не называются.
  ['текст | null', v.union([v.string(), v.null()]), 5, 'Нужен текст'],
  [
    'число | undefined',
    v.union([num, v.undefined()]),
    'z',
    'Нужно число, а не текст',
  ],
  ['только null', v.null(), 1, NO_FIT],
  ['значение или вид', v.union([v.literal('auto'), num]), 'z', NO_FIT],
  ['maxBytes — не в таблице', v.pipe(v.string(), v.maxBytes(1)), 'ab', NO_FIT],
  // Не объединение: вид совпал, а значение вида не годится.
  ['number NaN', num, Number.NaN, 'Нужно число'],
  // Вид поданного есть среди ожидаемых объединением: «Нужен текст, а не
  // текст» было бы бессмыслицей.
  ['uuid | email', v.union([uuid, email]), 'q', NO_FIT],
  ['email | url', v.union([email, v.pipe(v.string(), v.url())]), 'q', NO_FIT],
  ['F.day | F.uuid', v.union([day, uuid]), 'q', NO_FIT],
  ['F.day 2027-02-30', day, '2027-02-30', NO_DAY],
  ['F.day 2027-04-31', day, '2027-04-31', NO_DAY],
  ['F.day 2027-13-01', day, '2027-13-01', DATE],
  ['F.day 01.06.2027', day, '01.06.2027', DATE],
  ['F.day со временем', day, '2027-06-01T00:00:00Z', DATE],
  ['F.day ""', day, '', EMPTY],
  ['F.day null', day, null, EMPTY],
  ['F.day 5', day, 5, 'Нужен текст'],
  ['F.sensitive(F.day) 30 февраля', F.sensitive(day), '2027-02-30', NO_DAY],
  // Текст предела дня — только у `minValue` и `maxValue`.
  [
    'F.day, предел gtValue',
    v.pipe(day, v.gtValue('2027-01-01')),
    '2027-01-01',
    NO_FIT,
  ],
  [
    'F.day раньше предела',
    v.pipe(day, v.minValue('2027-01-01')),
    '2026-12-31',
    'Нужен день не раньше 2027-01-01',
  ],
  [
    'F.day позже предела',
    v.pipe(day, v.maxValue('2027-01-01')),
    '2027-01-02',
    'Нужен день не позже 2027-01-01',
  ],
  [
    'F.sensitive(F.day) раньше предела',
    F.sensitive(v.pipe(day, v.minValue('2027-01-01'))),
    '2026-12-31',
    NO_FIT,
  ],
  [
    'F.secret(F.day) позже предела',
    F.secret(v.pipe(day, v.maxValue('2027-01-01'))),
    '2027-01-02',
    NO_FIT,
  ],
  ['uuid | F.string ""', v.union([uuid, text]), '', NO_FIT],
  [
    'два объекта',
    v.union([v.object({ a: text }), v.object({ b: text })]),
    {},
    NO_FIT,
  ],
  [
    'два списка',
    v.union([
      v.pipe(v.array(num), v.minLength(2)),
      v.pipe(v.array(num), v.maxLength(0)),
    ]),
    [1],
    NO_FIT,
  ],
  [
    'две даты',
    v.union([
      v.pipe(v.date(), v.minValue(new Date(10))),
      v.pipe(v.date(), v.maxValue(new Date(1))),
    ]),
    new Date(5),
    NO_FIT,
  ],
  [
    'число от 5 | число до 1',
    v.union([v.pipe(num, v.minValue(5)), v.pipe(num, v.maxValue(1))]),
    3,
    NO_FIT,
  ],
];

describe('IssueText.of — что подано и что прочтёт человек', () => {
  test.each(ROWS)('%s', (_name, schema, value, expected) => {
    expect(read(v.object({ f: schema }), { f: value })).toEqual([
      'f',
      expected,
    ]);
  });
});

/** Вся схема и весь вход: имя, схема, поданное, путь, прочитанное. */
type Whole = [string, v.GenericSchema, unknown, string, string];

const kind = v.variant('k', [
  v.object({ k: v.literal('a') }),
  v.object({ k: v.literal('b') }),
]);

const WHOLE: Whole[] = [
  [
    'a.b "5"',
    v.object({ a: v.object({ b: num }) }),
    { a: { b: '5' } },
    'a.b',
    'Нужно число, а не текст',
  ],
  ['a.b нет', v.object({ a: v.object({ b: num }) }), { a: {} }, 'a.b', EMPTY],
  ['l.0 ""', v.object({ l: v.array(text) }), { l: [''] }, 'l.0', EMPTY],
  [
    'l.0 null',
    v.object({ l: v.array(text) }),
    { l: [null] },
    'l.0',
    'Нужен текст',
  ],
  [
    'l.0.n нет',
    v.object({ l: v.array(v.object({ n: num })) }),
    { l: [{}] },
    'l.0.n',
    EMPTY,
  ],
  ['variant: нет ключа', kind, {}, 'k', 'Нужно одно из значений: a, b'],
  [
    'variant: чужое значение',
    kind,
    { k: 'z' },
    'k',
    'Нужно одно из значений: a, b',
  ],
  ['variant: не объект', kind, 5, '', 'Нужен объект с полями'],
  [
    'record',
    v.record(v.string(), num),
    { a: 'x' },
    'a',
    'Нужно число, а не текст',
  ],
  ['нет ключа object', v.object({ basis: text }), {}, 'basis', EMPTY],
  ['нет ключа strict', v.strictObject({ basis: text }), {}, 'basis', EMPTY],
  ['лишний strict', v.strictObject({}), { at: 1 }, 'at', 'Такого поля нет'],
  ['нет ключа sensitive', v.object({ p: F.sensitive(text) }), {}, 'p', EMPTY],
  [
    'вход "x"',
    v.object({ a: text }),
    'x',
    '',
    'Нужен объект с полями, а не текст',
  ],
  ['вход null', v.object({ a: text }), null, '', 'Нужен объект с полями'],
  [
    'вход "x", есть секрет',
    v.object({ a: F.secret(text) }),
    'x',
    '',
    'Нужен объект с полями, а не текст',
  ],
  [
    'лишний рядом с секретом',
    v.strictObject({ a: v.optional(F.secret(text)) }),
    { at: 1 },
    'at',
    'Такого поля нет',
  ],
];

describe('IssueText.of — вход целиком и вложенное', () => {
  test.each(WHOLE)('%s', (_name, schema, value, path, expected) => {
    expect(read(schema, value)).toEqual([path, expected]);
  });
});

describe('IssueText.of — текст автора', () => {
  const typed = v.string('Нужна подпись');
  const counted = v.pipe(
    v.string(),
    v.minLength(8, (i) => `мало: ${i.input}`),
  );

  test.each<[string, v.GenericSchema, unknown, string]>([
    ['строкой', typed, 5, 'Нужна подпись'],
    ['функцией', counted, 'zq-sec', 'мало: zq-sec'],
    ['начатый с Invalid', v.string('Invalid name'), 5, 'Invalid name'],
  ])(
    'у открытого поля %s — без изменений',
    (_name, schema, value, expected) => {
      expect(read(v.object({ f: schema }), { f: value })[1]).toBe(expected);
    },
  );

  test.each<[string, v.GenericSchema, unknown, string]>([
    ['строкой', typed, 5, 'Нужен текст'],
    ['функцией', counted, 'zq-sec', 'Символов должно быть не меньше 8'],
  ])('у закрытого поля %s — слова ядра', (_name, schema, value, expected) => {
    expect(read(v.object({ f: F.secret(schema) }), { f: value })[1]).toBe(
      expected,
    );
  });

  test('с хвостом как у valibot, но не с «Invalid» — без изменений', () => {
    const own = 'Мало: Expected >=3 but received 1';
    const schema = v.pipe(v.string(), v.minLength(3, own));
    expect(read(schema, 'a')[1]).toBe(own);
  });

  // Принятый предел: такой текст неотличим от стандартного.
  test('дословно повторивший вид valibot заменяется русским', () => {
    const schema = v.pipe(
      v.string(),
      v.minLength(3, 'Invalid length: Expected >=3 but received 1'),
    );
    expect(read(schema, 'a')[1]).toBe('Символов должно быть не меньше 3');
  });
});

/** Ограничение с текстом автора: по нему видно, закрыто ли поле. */
const own = v.pipe(v.string(), v.minLength(8, 'текст автора'));
const CLOSED = 'Символов должно быть не меньше 8';

describe('IssueText.of — какое поле закрыто', () => {
  // Ключи пути — списком: точка в ключе не делит его на два поля.
  const literal = F.secret(v.literal('hunter2'));

  test.each<[string, v.GenericSchema, unknown, string]>([
    [
      'закрытое поле с точкой в entries',
      v.object({ 'u.p': literal }),
      {},
      'u.p',
    ],
    [
      'присланный ключ с точкой по схеме rest',
      v.objectWithRest({ o: v.object({}) }, literal),
      { o: {} },
      'o.x',
    ],
  ])('%s — слова ядра', (_name, schema, rest, key) => {
    const value = { ...(rest as object), [key]: 'z' };
    expect(read(schema, value)).toEqual([key, NO_FIT]);
  });

  test('поле с точкой: текст автора-функции не виден ни в of, ни в diagnostic', () => {
    const Form = v.object({
      'u.p': F.secret(
        v.pipe(
          v.string(),
          v.minLength(8, (i) => `мало: ${i.input}`),
        ),
      ),
    });
    const issue = firstIssue(Form, { 'u.p': 'zq-sec' });
    expect(IssueText.of(Form, issue)).toBe(CLOSED);
    expect(IssueText.diagnostic(Form, issue)).toBe(CLOSED);
  });

  test('profile.phone: соседнее открытое поле сохраняет текст автора', () => {
    const Form = v.object({
      profile: v.object({ phone: F.sensitive(own), nick: own }),
    });
    const value = { profile: { phone: 'ph0ne', nick: 'nick' } };
    expect(textAt(Form, value, 'profile.phone')).toBe(CLOSED);
    expect(textAt(Form, value, 'profile.nick')).toBe('текст автора');
  });

  test('profile помечен целиком: закрыт весь путь под ним', () => {
    const Form = v.object({
      profile: F.sensitive(v.object({ phone: own })),
    });
    expect(textAt(Form, { profile: { phone: 'p' } }, 'profile.phone')).toBe(
      CLOSED,
    );
  });

  test('метка в элементе массива закрывает и соседа (консервативно)', () => {
    const Form = v.object({
      items: v.array(v.object({ a: F.sensitive(own), b: own })),
    });
    const value = { items: [{ a: 'sEcr3t', b: 'sh0rt' }] };
    expect(textAt(Form, value, 'items.0.a')).toBe(CLOSED);
    expect(textAt(Form, value, 'items.0.b')).toBe(CLOSED);
  });

  test('массив без меток — текст автора', () => {
    const Form = v.object({ items: v.array(v.object({ b: own })) });
    expect(textAt(Form, { items: [{ b: 'b' }] }, 'items.0.b')).toBe(
      'текст автора',
    );
  });

  test('variant в массиве: открытая ветка тоже закрыта (ФР-7)', () => {
    const Form = v.object({
      answers: v.array(
        v.variant('kind', [
          v.object({ kind: v.literal('a'), secret: F.secret(own) }),
          v.object({ kind: v.literal('b'), note: own }),
        ]),
      ),
    });
    expect(
      textAt(Form, { answers: [{ kind: 'b', note: 'n' }] }, 'answers.0.note'),
    ).toBe(CLOSED);
  });

  test('весь вход — закрытая схема', () => {
    expect(read(F.secret(own), 'zq-sec')).toEqual(['', CLOSED]);
  });

  test('ключ Map не строка (путь не строится) — как пустой путь', () => {
    const Form = v.map(v.object({ id: v.string() }), F.sensitive(own));
    expect(read(Form, new Map([[{ id: 'k' }, 'zq-sec']]))).toEqual([
      '',
      CLOSED,
    ]);
  });

  test.each<[string, v.GenericSchema]>([
    ['literal', v.literal('hunter2')],
    ['picklist', v.picklist(['hunter2', 'other'])],
    ['объединение литералов', v.union([v.literal('hunter2'), v.literal(2)])],
    ['предел-дата', v.pipe(v.string(), v.minValue('hunter2'))],
  ])('закрытый %s не называет значений схемы', (_name, schema) => {
    expect(read(v.object({ f: F.secret(schema) }), { f: 'a' })[1]).toBe(NO_FIT);
  });
});

describe('IssueText.diagnostic — для разработчика', () => {
  test('открытое поле — текст valibot с полученным значением', () => {
    const Form = v.object({ n: v.number() });
    const issue = firstIssue(Form, { n: 'zq' });
    expect(IssueText.diagnostic(Form, issue)).toBe(
      'Invalid type: Expected number but received "zq"',
    );
  });

  test('закрытое поле — слова ядра, без значения', () => {
    const Form = v.object({ pass: F.secret(own) });
    const issue = firstIssue(Form, { pass: 'zq-sec' });
    expect(IssueText.diagnostic(Form, issue)).toBe(CLOSED);
  });
});

describe('IssueText — открытое поле рядом с секретом (R-115)', () => {
  const LEAK = 'секрет\nне туда';
  const near = (f: v.GenericSchema) =>
    v.object({ f, token: F.secret(v.string()) });
  const at = (schema: v.GenericSchema, f: unknown) =>
    firstIssue(schema, { f, token: 't' });
  const url = (message: (i: v.BaseIssue<unknown>) => string) =>
    v.pipe(v.string(), v.url(message));

  // Текст-функция видит поданное — как она его повторит, по тексту не узнать.
  test.each<[string, v.GenericSchema, unknown, string]>([
    ['целиком', url((i) => `не то: ${i.input}`), LEAK, 'Нужна ссылка'],
    ['в JSON', url((i) => JSON.stringify(i.input)), LEAK, 'Нужна ссылка'],
    ['срезом', url((i) => String(i.input).slice(0, 6)), LEAK, 'Нужна ссылка'],
    [
      'списком',
      v.pipe(
        v.array(v.string()),
        v.check(
          () => false,
          (i) => i.input.join(', '),
        ),
      ),
      [LEAK],
      NO_FIT,
    ],
    [
      'из rawCheck',
      v.pipe(
        v.string(),
        v.rawCheck(({ dataset, addIssue }) => {
          if (dataset.typed) addIssue({ message: `не то: ${dataset.value}` });
        }),
      ),
      LEAK,
      NO_FIT,
    ],
  ])('текст собран %s — слова ядра', (_name, schema, given, text) => {
    expect(IssueText.of(near(schema), at(near(schema), given))).toBe(text);
  });

  const Lines = v.array(v.object({ note: own }));
  test.each<[string, v.GenericSchema, unknown]>([
    ['проверка', own, 'ab'],
    ['поданное — часть текста', own, 'а'],
    ['поданное пусто', own, ''],
    ['текст у самой схемы', v.string('текст автора'), 5],
    ['под обёртками', v.optional(v.nullable(own)), 'ab'],
    ['под lazy', v.lazy(() => own), 'ab'],
    ['в вариантах', v.union([v.number(), v.boolean()], 'текст автора'), 'ab'],
  ])('готовая строка автора остаётся: %s', (name, schema, given) => {
    // `lazy` закрыт целиком и без секрета: обход меток его не разбирает.
    const text = name === 'под lazy' ? CLOSED : 'текст автора';
    expect(IssueText.of(near(schema), at(near(schema), given))).toBe(text);
  });

  test('готовая строка в строке списка остаётся', () => {
    const issue = at(near(Lines), [{ note: 'ab' }]);
    expect(IssueText.of(near(Lines), issue)).toBe('текст автора');
  });

  test.each<[string, v.GenericSchema]>([
    ['чувствительное', F.sensitive(v.string())],
    ['lazy без метки', v.lazy(() => v.string())],
    ['Map без метки', v.map(v.string(), v.string())],
  ])('секрета нет, рядом %s — текст-функция как есть', (_name, other) => {
    const Form = v.object({
      f: url((i) => `не то: ${i.input}`),
      other: v.optional(other),
    });
    const issue = firstIssue(Form, { f: 'abc' });
    expect(IssueText.of(Form, issue)).toBe('не то: abc');
    const n = v.object({ n: v.number(), other: v.optional(other) });
    expect(IssueText.diagnostic(n, firstIssue(n, { n: 'zq' }))).toBe(
      'Invalid type: Expected number but received "zq"',
    );
  });

  test('diagnostic — слова ядра, без полученного значения', () => {
    const Form = near(v.number());
    expect(IssueText.diagnostic(Form, at(Form, LEAK))).toBe(
      'Нужно число, а не текст',
    );
  });
});

describe('IssueText.diagnostic — F.uuid', () => {
  test('негодный uuid — прежний текст valibot со значением', () => {
    const issue = firstIssue(uuid, 'ABC');
    expect(IssueText.diagnostic(uuid, issue)).toBe(
      'Invalid UUID: Received "ABC"',
    );
  });
});

describe('IssueText.diagnostic — F.day', () => {
  test('дня нет в календаре — тот же вид, что у valibot, со значением', () => {
    const issue = firstIssue(day, '2027-02-30');
    expect(IssueText.diagnostic(day, issue)).toBe(
      'Invalid date: Received "2027-02-30"',
    );
  });
});

describe('IssueText.neutral', () => {
  test('без схемы: те же слова, что у закрытого поля, без литерала', () => {
    const issue = firstIssue(v.literal('hunter2'), 'zzz-wrong');
    expect(IssueText.neutral(issue)).toBe(NO_FIT);
  });

  test('текст автора не берётся', () => {
    expect(IssueText.neutral(firstIssue(own, 'zq-sec'))).toBe(CLOSED);
  });
});
