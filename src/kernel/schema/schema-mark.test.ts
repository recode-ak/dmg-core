import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { F } from '../fields/fields';
import { SchemaMark } from './schema-mark';
import { SensitiveMask } from './sensitive-mask';

// Ключ метки различает `F.sensitive` и `F.secret` (D-116). Сам обход
// держит `sensitive-mask.test.ts`.

const secret = new SchemaMark('secret');
const sensitive = new SchemaMark('sensitive');
const service = new SchemaMark('service');

const Secret = F.secret(F.string('Пароль'));
const Personal = F.sensitive(F.string('Телефон'));

describe('SchemaMark(secret).contains', () => {
  test('F.secret и под обёрткой — да', () => {
    expect(secret.contains(Secret)).toBe(true);
    expect(secret.contains(v.optional(Secret))).toBe(true);
  });

  test('F.sensitive и обычное поле — нет', () => {
    expect(secret.contains(Personal)).toBe(false);
    expect(secret.contains(F.string('Ник'))).toBe(false);
  });

  test('схема в хвосте pipe — метка в ней тоже найдена (fail-closed)', () => {
    const tail = (token: v.GenericSchema<string>) =>
      v.pipe(
        v.string(),
        v.transform((raw) => ({ token: raw })),
        v.object({ token }),
      );
    expect(secret.contains(tail(F.secret(v.string())))).toBe(true);
    expect(secret.contains(tail(v.string()))).toBe(false);
  });
});

describe('SchemaMark(sensitive).contains', () => {
  test('F.sensitive и F.secret — да', () => {
    expect(sensitive.contains(Personal)).toBe(true);
    expect(sensitive.contains(Secret)).toBe(true);
  });
});

describe('SchemaMark.at', () => {
  const schema = v.object({
    nick: F.string('Ник'),
    code: Secret,
    phone: Personal,
  });

  test('поле объекта по пути — по ключу метки', () => {
    expect(secret.at(schema, 'code')).toBe(true);
    expect(secret.at(schema, 'nick')).toBe(false);
    expect(secret.at(schema, 'phone')).toBe(false);
    expect(sensitive.at(schema, 'code')).toBe(true);
    expect(sensitive.at(schema, 'phone')).toBe(true);
    expect(sensitive.at(schema, 'nick')).toBe(false);
  });

  test('путь списком ключей: точка в ключе — часть имени', () => {
    const dotted = v.object({ 'u.p': Secret });
    expect(secret.at(dotted, ['u.p'])).toBe(true);
    expect(secret.at(dotted, ['u', 'p'])).toBe(false);
    // Строка, как и прежде, делится по точке.
    expect(secret.at(dotted, 'u.p')).toBe(false);
  });

  test('объект pipe с меткой в хвостовой схеме — поле под ним закрыто', () => {
    const Form = v.object({
      card: v.pipe(
        v.object({ token: v.string() }),
        v.object({ token: F.secret(v.string()) }),
      ),
    });
    expect(new SchemaMark('secret').at(Form, 'card.token')).toBe(true);
  });
});

describe('SchemaMark — разбор схемы по ключу', () => {
  test('помеченная обёртка не объект и ветвей не раскрывает по своему ключу, по чужому — объект', () => {
    const marked = F.secret(v.object({ a: v.string() }));
    expect(secret.isObject(marked)).toBe(false);
    expect(secret.branches(marked)).toEqual([marked]);
    const personal = F.sensitive(v.object({ a: v.string() }));
    expect(secret.isObject(personal)).toBe(true);
  });
});

describe('SchemaMark(service) (D-125)', () => {
  const Counter = () => F.service(F.int('Счётчик'));

  test('marked: служебное — да; sensitive и обычное поле — нет', () => {
    expect(service.marked(Counter())).toBe(true);
    expect(service.marked(Personal)).toBe(false);
    expect(service.marked(F.int('Число'))).toBe(false);
  });

  test('at: поле объекта по пути', () => {
    const schema = v.object({ n: Counter(), nick: F.string('Ник') });
    expect(service.at(schema, 'n')).toBe(true);
    expect(service.at(schema, 'nick')).toBe(false);
  });
});

describe('SchemaMark(sensitive).reshaped — преобразование меняет форму помеченного', () => {
  const personal = v.object({ nick: F.string('Ник'), phone: Personal });
  const rename = v.transform((raw: unknown) => ({ renamed: raw }));
  const after = <T extends v.GenericSchema>(schema: T) =>
    v.pipe(schema, rename);

  test('transform после объекта с меткой — да', () => {
    expect(sensitive.reshaped(after(personal))).toBe(true);
  });

  test('то же в поле объекта, в списке и в ветке variant — да', () => {
    expect(sensitive.reshaped(v.object({ user: after(personal) }))).toBe(true);
    expect(sensitive.reshaped(v.array(after(personal)))).toBe(true);
    const variant = v.variant('kind', [
      v.object({ kind: v.literal('a'), user: after(personal) }),
      v.object({ kind: v.literal('b') }),
    ]);
    expect(sensitive.reshaped(variant)).toBe(true);
  });

  test('lazy под transform — да: что внутри, не разобрать', () => {
    expect(sensitive.reshaped(after(v.lazy(() => personal)))).toBe(true);
  });

  test('transform помеченного строкового поля — да', () => {
    expect(sensitive.reshaped(v.pipe(Personal, v.trim()))).toBe(true);
  });

  test('без преобразования — нет', () => {
    expect(sensitive.reshaped(personal)).toBe(false);
    expect(sensitive.reshaped(Personal)).toBe(false);
    expect(sensitive.reshaped(v.array(personal))).toBe(false);
  });

  test('проверка и описание после помеченного формы не меняют — нет', () => {
    const schema = v.pipe(
      personal,
      v.check(() => true),
      v.description('Пользователь'),
    );
    expect(sensitive.reshaped(schema)).toBe(false);
  });

  test('transform соседнего поля — нет: маска справляется', () => {
    const schema = v.object({ nick: after(F.string('Ник')), phone: Personal });
    expect(sensitive.reshaped(schema)).toBe(false);
  });

  test('transform до помеченной схемы в pipe — нет', () => {
    const schema = v.pipe(
      v.string(),
      v.transform((raw) => ({ renamed: raw })),
      v.object({ renamed: Personal }),
    );
    expect(sensitive.reshaped(schema)).toBe(false);
  });

  test('помечено целиком снаружи преобразованного — нет', () => {
    expect(sensitive.reshaped(F.sensitive(after(personal)))).toBe(false);
    expect(sensitive.reshaped(v.array(F.secret(after(personal))))).toBe(false);
  });

  test('brand, flavor и readonly формы не меняют — нет', () => {
    expect(sensitive.reshaped(v.pipe(personal, v.brand('User')))).toBe(false);
    expect(sensitive.reshaped(v.pipe(personal, v.flavor('User')))).toBe(false);
    expect(sensitive.reshaped(v.pipe(personal, v.readonly()))).toBe(false);
  });

  test('просто lazy — нет: неразбираемое маска скрывает целиком', () => {
    expect(sensitive.reshaped(v.lazy(() => personal))).toBe(false);
  });

  test('transform без метки под ним — нет', () => {
    expect(sensitive.reshaped(after(v.object({ a: v.string() })))).toBe(false);
  });
});

describe('SchemaMark(sensitive).reshaped — преобразование внутри схемы', () => {
  const Row = v.object({ name: v.string(), phone: Personal });
  const Flat = v.object({ name: v.string(), phone: v.string() });
  const ToContact = v.pipe(
    Flat,
    v.transform((r) => ({ contact: `${r.name} ${r.phone}` })),
  );
  const renamed = v.pipe(
    v.literal('a'),
    v.transform(() => 'b' as const),
  );
  const marked = v.object({ k: renamed, phone: Personal });
  const open = v.object({ k: v.literal('b'), phone: v.string() });

  test.each([
    ['хвостовая схема pipe', v.pipe(Row, ToContact)],
    ['она же в поле объекта', v.object({ row: v.pipe(Row, ToContact) })],
    ['в списке', v.array(v.pipe(Row, ToContact))],
    [
      'под optional хвост',
      v.pipe(Row as v.GenericSchema, v.optional(ToContact)),
    ],
    [
      'хвост с неразбираемым видом',
      v.pipe(
        Row,
        v.lazy(() => ToContact),
      ),
    ],
    ['преобразованный ключ variant', v.variant('k', [marked, open])],
    [
      'преобразованный ключ вложенного variant',
      v.variant('t', [
        v.variant('k', [
          v.object({ t: v.literal('x'), k: renamed, phone: Personal }),
        ]),
        v.object({ t: v.literal('y'), phone: v.string() }),
      ]),
    ],
    [
      'преобразованный внешний ключ вложенного variant',
      v.variant('t', [
        v.variant('k', [
          v.object({ t: renamed, k: v.literal('x'), phone: Personal }),
        ]),
        v.object({ t: v.literal('b'), k: v.literal('x'), phone: v.string() }),
      ]),
    ],
  ])('%s — да', (_name, schema) => {
    expect(sensitive.reshaped(schema)).toBe(true);
  });

  test.each([
    [
      'хвостовая схема только с проверкой',
      v.pipe(
        Row,
        v.pipe(
          Flat,
          v.check(() => true),
        ),
      ),
    ],
    ['хвост с brand внутри', v.pipe(Row, v.pipe(Flat, v.brand('Row')))],
    [
      'преобразование соседнего поля ветки variant',
      v.variant('k', [
        v.object({
          k: v.literal('a'),
          nick: v.pipe(v.string(), v.trim()),
          phone: Personal,
        }),
        open,
      ]),
    ],
    [
      'преобразующая схема до помеченной',
      v.pipe(
        v.pipe(
          v.string(),
          v.transform((raw) => ({ renamed: raw })),
        ),
        v.object({ renamed: Personal }),
      ),
    ],
    [
      'преобразованный ключ variant без меток',
      v.variant('k', [
        v.object({ k: renamed }),
        v.object({ k: v.literal('b') }),
      ]),
    ],
  ])('%s — нет', (_name, schema) => {
    expect(sensitive.reshaped(schema)).toBe(false);
  });
});

// Замок целиком: разобранное значение под маской той же схемы. Помеченное либо
// не видно, либо описание с такой схемой отвергается (`reshaped`).
describe('помеченное не видно после маски либо отказ', () => {
  const PHONE = '+77010000000';
  const mask = new SensitiveMask();
  const Row = v.object({ name: v.string(), phone: Personal });
  const Flat = v.object({ name: v.string(), phone: v.string() });
  const contact = (r: { name: string; phone: string }) => ({
    contact: `${r.name} ${r.phone}`,
  });
  const ToContact = v.pipe(Flat, v.transform(contact));
  const Contact = v.pipe(Row, ToContact);
  const row = { name: 'Аня', phone: PHONE };
  const a = v.literal('a');
  const b = v.literal('b');
  const renamed = v.pipe(
    a,
    v.transform(() => 'b' as const),
  );
  const open = { phone: v.string() };
  const closed = { phone: Personal };
  const x = { k: a, x: v.optional(v.string()), ...open };
  const y = { k: a, y: v.string(), ...closed };

  test.each<[string, v.GenericSchema, unknown]>([
    ['pipe в хвосте', Contact, row],
    ['поле', v.object({ f: Contact }), { f: row }],
    ['список', v.array(Contact), [row]],
    ['optional', v.pipe(Row as v.GenericSchema, v.optional(ToContact)), row],
    ['optional с умолчанием', v.optional(Contact, row), undefined],
    ['nullable', v.nullable(Contact), row],
    ['tuple', v.tuple([Contact]), [row]],
    ['tupleWithRest', v.tupleWithRest([v.string()], Contact), ['s', row]],
    ['record', v.record(v.string(), Contact), { one: row }],
    ['map', v.map(v.string(), Contact), new Map([['one', row]])],
    ['set', v.set(Contact), new Set([row])],
    ['intersect', v.intersect([Row, v.object({ name: v.string() })]), row],
    ['intersect в хвосте', v.pipe(Row, v.intersect([ToContact])), row],
    ['union в хвосте', v.pipe(Row, v.union([ToContact])), row],
    ['lazy', v.lazy(() => Contact), row],
    [
      'lazy в хвосте',
      v.pipe(
        Row,
        v.lazy(() => ToContact),
      ),
      row,
    ],
    ['fallback', v.fallback(Contact, { contact: '' }), row],
    [
      'rawTransform в хвосте',
      v.pipe(
        Row,
        v.pipe(
          Flat,
          v.rawTransform(({ dataset }) => contact(dataset.value)),
        ),
      ),
      row,
    ],
    [
      'преобразованный ключ variant',
      v.variant('k', [
        v.object({ k: renamed, ...closed }),
        v.object({ k: b, ...open }),
      ]),
      { k: 'a', phone: PHONE },
    ],
    [
      'преобразованный ключ в union',
      v.union([
        v.object({ k: renamed, ...closed }),
        v.object({ k: b, ...open }),
      ]),
      { k: 'a', phone: PHONE },
    ],
    [
      'две ветки variant с одним ключом',
      v.variant('k', [v.object(x), v.object(y)]),
      { k: 'a', y: '1', phone: PHONE },
    ],
    [
      'помеченная целиком ветка с тем же ключом',
      v.variant('k', [
        v.object(x),
        F.sensitive(v.object({ k: a, y: v.string(), ...open })),
      ]),
      { k: 'a', y: '1', phone: PHONE },
    ],
    [
      'внешний ключ вложенного variant',
      v.variant('t', [
        v.variant('k', [v.object({ t: a, k: a, ...open })]),
        v.object({ t: b, k: a, ...closed }),
      ]),
      { t: 'b', k: 'a', phone: PHONE },
    ],
    [
      'помеченный целиком вложенный variant',
      v.variant('t', [
        F.sensitive(v.variant('k', [v.object({ t: a, k: a, ...open })])),
        v.object({ t: b, k: a, ...open }),
      ]),
      { t: 'a', k: 'a', phone: PHONE },
    ],
    [
      'ключа exactOptional нет в значении',
      v.variant('k', [
        v.object({ k: v.exactOptional(a), y: v.string(), ...closed }),
        v.object({ k: v.optional(b), ...open }),
      ]),
      { y: '1', phone: PHONE },
    ],
    [
      'fallback в ключе variant',
      v.variant('k', [
        v.object({ k: v.fallback(a, 'b' as 'a'), ...closed }),
        v.object({ k: b, ...open }),
      ]),
      { k: 'z', phone: PHONE },
    ],
  ])('%s', (_name, schema, input) => {
    const output = v.parse(schema, input);
    expect(Bun.inspect(output)).toContain(PHONE);
    const seen =
      !sensitive.reshaped(schema) &&
      Bun.inspect(mask.apply(schema, output)).includes(PHONE);
    expect(seen).toBe(false);
  });
});
