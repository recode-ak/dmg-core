import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { F } from '../fields/fields';
import { IssuePath } from './issue-path';

// Путь замечания (R-115): ключ, которого нет в схеме, — это данные. Под
// `F.secret` путь обрывается перед ним; имена полей и номера остаются.

const KEY = 'секретный.ключ';
const Url = v.pipe(v.string(), v.url());
const Links = v.record(v.string(), Url);
/** `Links` с негодной ссылкой под секретным ключом. */
const leak = { [KEY]: 'не ссылка' };
/** Дерево без меток: обход меток вид `lazy` не разбирает. */
const Tree: v.GenericSchema = v.object({
  name: v.string(),
  kids: v.optional(v.array(v.lazy(() => Tree))),
});
const Login = v.object({ login: v.string(), password: v.string() });

/** Имя, схема, поданное, путь первого замечания. */
type Row = [string, v.GenericSchema, unknown, string];

const CUT: Row[] = [
  ['record под меткой', v.object({ f: F.secret(Links) }), { f: leak }, 'f'],
  [
    'метка в ключе record',
    v.object({ f: v.record(F.secret(v.string()), Url) }),
    { f: leak },
    'f',
  ],
  [
    'метка выше: объект помечен целиком',
    v.object({ f: F.secret(v.object({ links: Links })) }),
    { f: { links: leak } },
    'f.links',
  ],
  [
    'под обёрткой и pipe',
    v.object({
      f: v.optional(
        v.pipe(
          F.secret(Links),
          v.check(() => true),
        ),
      ),
    }),
    { f: leak },
    'f',
  ],
  [
    'метка в хвостовой схеме pipe',
    v.object({ f: v.pipe(v.unknown(), F.secret(Links)) }),
    { f: leak },
    'f',
  ],
  [
    'record в списке под меткой',
    v.object({ f: F.secret(v.array(Links)) }),
    { f: [leak] },
    'f.0',
  ],
  [
    'rest объекта под меткой',
    v.object({ f: F.secret(v.objectWithRest({ a: v.number() }, Url)) }),
    { f: { a: 1, ...leak } },
    'f',
  ],
  [
    'лишний ключ под меткой',
    v.object({ f: F.secret(v.strictObject({})) }),
    { f: leak },
    'f',
  ],
  [
    'ветка variant под меткой',
    v.object({
      f: F.secret(
        v.variant('kind', [v.object({ kind: v.literal('a'), links: Links })]),
      ),
    }),
    { f: { kind: 'a', links: leak } },
    'f.links',
  ],
  ['вход — record под меткой', F.secret(Links), leak, ''],
  [
    'помеченный record в открытом record',
    v.object({ f: v.record(v.string(), F.secret(Links)) }),
    { f: { a: leak } },
    'f.a',
  ],
  [
    'помеченный record в rest объекта',
    v.objectWithRest({ a: v.number() }, F.secret(Links)),
    { a: 1, x: leak },
    'x',
  ],
  [
    'метка в ключе Map: вид не разбирается',
    v.object({ f: v.map(F.secret(v.string()), Url) }),
    { f: new Map([[KEY, 'не ссылка']]) },
    'f',
  ],
  [
    'record рядом со списком в union под меткой',
    v.object({ f: F.secret(v.union([v.array(v.string()), Links])) }),
    { f: leak },
    'f',
  ],
  [
    'метка в ключе record, рядом в union кортеж',
    v.object({
      f: v.union([v.tuple([v.string()]), v.record(F.secret(v.string()), Url)]),
    }),
    { f: leak },
    'f',
  ],
  [
    'негодный ключ открытого record рядом с секретом',
    v.object({
      f: v.record(v.picklist(['a', 'b']), v.string()),
      token: F.secret(v.string()),
    }),
    { f: leak, token: 't' },
    'f',
  ],
  [
    'record под меткой внутри lazy',
    v.object({ f: v.lazy(() => F.secret(Links)) }),
    { f: leak },
    'f',
  ],
  [
    'lazy выбирает схему по поданному: что в нём, заранее не видно',
    v.object({
      f: v.lazy((input) => {
        if (input === undefined) throw new Error('нечего выбирать');
        return Links;
      }),
    }),
    { f: leak },
    'f',
  ],
  [
    'lazy выбирает схему по поданному, без него — ветка без секрета',
    v.object({
      f: v.lazy((input) => (input === undefined ? v.string() : Links)),
    }),
    { f: leak },
    'f',
  ],
  [
    'негодный ключ открытого Map рядом с секретом',
    v.object({
      f: v.map(v.picklist(['a', 'b']), v.string()),
      token: F.secret(v.string()),
    }),
    { f: new Map([[KEY, 'x']]), token: 't' },
    'f',
  ],
  [
    'ключ Map под меткой',
    v.object({ f: F.secret(v.map(v.string(), Url)) }),
    { f: new Map([[KEY, 'не ссылка']]) },
    'f',
  ],
];

describe('IssuePath.of — под F.secret ключ из данных не виден', () => {
  test.each(CUT)('%s', (_name, schema, value, path) => {
    const { issues } = v.safeParse(schema, value);
    if (issues === undefined) throw new Error('замечаний нет — тест неверен');
    expect(v.getDotPath(issues[0])).toContain(KEY);
    expect(IssuePath.of(schema, issues[0])).toBe(path);
  });
});

describe('IssuePath.of — остальное как у valibot', () => {
  test.each<[string, v.GenericSchema, unknown, string]>([
    [
      'поле помеченного объекта: что исправить, видно',
      v.object({ f: F.secret(Login) }),
      { f: { login: 'a' } },
      'f.password',
    ],
    [
      'строка списка под меткой',
      v.object({ f: F.secret(v.array(v.string())) }),
      { f: ['a', 1] },
      'f.1',
    ],
    [
      'секрет в строке списка',
      v.object({ f: v.array(v.object({ token: F.secret(v.string()) })) }),
      { f: [{ token: 1 }] },
      'f.0.token',
    ],
    [
      'кортеж под меткой',
      v.object({ f: F.secret(v.tuple([v.string(), v.number()])) }),
      { f: ['a', 'b'] },
      'f.1',
    ],
    [
      'поле варианта union под меткой',
      v.object({ f: F.secret(v.union([v.number(), v.object({ u: Url })])) }),
      { f: { u: 'x' } },
      'f.u',
    ],
    [
      'поле intersect под меткой',
      v.object({
        f: F.secret(v.intersect([v.object({ u: Url }), v.looseObject({})])),
      }),
      { f: { u: 'x' } },
      'f.u',
    ],
    [
      'record в открытом union',
      v.object({ f: v.union([v.number(), Links]), t: F.secret(v.string()) }),
      { f: { a: 'x' }, t: 't' },
      'f.a',
    ],
    [
      'record в открытом intersect',
      v.object({ f: v.intersect([Links]), t: F.secret(v.string()) }),
      { f: { a: 'x' }, t: 't' },
      'f.a',
    ],
    [
      'record рядом с секретом, не под меткой',
      v.object({ links: Links, token: F.secret(v.string()) }),
      { links: { a: 'x' }, token: 't' },
      'links.a',
    ],
    [
      'незнакомое поле рядом с секретом — опечатку видно',
      v.strictObject({ text: F.secret(v.string()) }),
      { text: 'a', txt: 'b' },
      'txt',
    ],
    [
      'record под F.sensitive — D-124',
      v.object({ f: F.sensitive(Links) }),
      { f: { a: 'x' } },
      'f.a',
    ],
    ['lazy без метки', Tree, { name: 'a', kids: [{ name: 1 }] }, 'kids.0.name'],
    [
      'lazy без метки рядом с секретом',
      v.object({ tree: Tree, token: F.secret(v.string()) }),
      { tree: { name: 'a', kids: [{ name: 1 }] }, token: 't' },
      'tree.kids.0.name',
    ],
    [
      'открытый record внутри lazy рядом с секретом',
      v.object({ f: v.lazy(() => Links), token: F.secret(v.string()) }),
      { f: { a: 'x' }, token: 't' },
      'f.a',
    ],
    [
      'Map без метки рядом с секретом',
      v.object({ m: v.map(v.string(), Url), token: F.secret(v.string()) }),
      { m: new Map([['a', 'x']]), token: 't' },
      'm.a',
    ],
    [
      'Set: у элемента имени нет',
      v.object({ m: v.set(Url), token: F.secret(v.string()) }),
      { m: new Set(['x']), token: 't' },
      '',
    ],
    ['замечание ко входу целиком', F.secret(v.string()), 1, ''],
  ])('%s', (_name, schema, value, path) => {
    const { issues } = v.safeParse(schema, value);
    expect(issues?.map((issue) => IssuePath.of(schema, issue))).toEqual([path]);
  });
});
