import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { BaseEntityFields, F } from '#core/kernel/fields/fields';
import { FieldDiff } from './field-diff';

// Патч записи агрегата для лога операций (D-86): что изменила операция,
// по полям state; помеченные поля — без значений.

const T0 = Date.UTC(2026, 9, 1);
const T1 = T0 + 60_000;

const Item = v.object({
  name: F.string('Название'),
  code: F.sensitive(F.string('Код')),
});

const State = v.object({
  ...BaseEntityFields,
  title: F.string('Название'),
  status: F.picklist(['open', 'done'], 'Статус'),
  tags: v.array(v.string()),
  owner: v.object({
    name: F.string('Имя'),
    contact: v.object({ city: F.string('Город') }),
  }),
  pin: v.optional(F.sensitive(F.string('Пин'))),
  items: v.array(Item),
  doneAt: v.optional(F.timestamp('выполнения')),
});

type State = v.InferOutput<typeof State>;

const base = (): State => ({
  uuid: '7b0c1f5e-4a5b-4c8e-9a51-2f6d3e8b9c10',
  createdAt: T0,
  updatedAt: T0,
  version: 3,
  title: 'Задача',
  status: 'open',
  tags: ['a'],
  owner: { name: 'Нур', contact: { city: 'Уральск' } },
  items: [{ name: 'хлеб', code: '111' }],
});

const diff = new FieldDiff(State);

/** Изменения в порядке пути: порядок обхода — не контракт. */
function changes(before: State | undefined, after: State) {
  return [...diff.between(before, after)].sort((a, b) =>
    a.path.localeCompare(b.path),
  );
}

describe('FieldDiff.between — изменённый агрегат', () => {
  test('примитив — лист: путь, было, стало', () => {
    expect(changes(base(), { ...base(), status: 'done' })).toEqual([
      { path: 'status', from: 'open', to: 'done' },
    ]);
  });

  test('вложенный объект — по полям, путь через точку', () => {
    const after = {
      ...base(),
      owner: { name: 'Нур', contact: { city: 'Астана' } },
    };
    expect(changes(base(), after)).toEqual([
      { path: 'owner.contact.city', from: 'Уральск', to: 'Астана' },
    ]);
  });

  test('массив — лист целиком', () => {
    expect(changes(base(), { ...base(), tags: ['a', 'b'] })).toEqual([
      { path: 'tags', from: ['a'], to: ['a', 'b'] },
    ]);
  });

  test('одинаковые листы не пишутся: структурное равенство, не ссылка', () => {
    const after = {
      ...base(),
      tags: ['a'],
      owner: structuredClone(base().owner),
    };
    expect(changes(base(), after)).toEqual([]);
  });

  test('BaseEntityFields пропускаются', () => {
    const after = { ...base(), updatedAt: T1, version: 4 };
    expect(changes(base(), after)).toEqual([]);
  });

  test('появилось необязательное поле — from: undefined', () => {
    expect(changes(base(), { ...base(), doneAt: T1 })).toEqual([
      { path: 'doneAt', from: undefined, to: T1 },
    ]);
  });

  test('пропало необязательное поле — to: undefined', () => {
    expect(changes({ ...base(), doneAt: T1 }, base())).toEqual([
      { path: 'doneAt', from: T1, to: undefined },
    ]);
  });

  test('несколько полей — запись на каждый изменённый лист', () => {
    const after = { ...base(), title: 'Другая', status: 'done' as const };
    expect(changes(base(), after)).toEqual([
      { path: 'status', from: 'open', to: 'done' },
      { path: 'title', from: 'Задача', to: 'Другая' },
    ]);
  });
});

describe('FieldDiff.between — созданный агрегат', () => {
  test('базы нет — поля верхнего уровня с from: undefined, кроме BaseEntityFields; массив — поэлементная маска', () => {
    expect(changes(undefined, base())).toEqual([
      {
        path: 'items',
        from: undefined,
        to: [{ name: 'хлеб', code: '[redacted]' }],
      },
      { path: 'owner', from: undefined, to: base().owner },
      { path: 'status', from: undefined, to: 'open' },
      { path: 'tags', from: undefined, to: ['a'] },
      { path: 'title', from: undefined, to: 'Задача' },
    ]);
  });
});

describe('FieldDiff.between — помеченные поля', () => {
  test('помеченный лист — redacted без значений', () => {
    const [change] = changes(
      { ...base(), pin: '1111' },
      { ...base(), pin: '2222' },
    );
    expect(change).toEqual({ path: 'pin', redacted: true });
    expect(JSON.stringify(change)).not.toContain('1111');
    expect(JSON.stringify(change)).not.toContain('2222');
  });

  test('массив VO с помеченным полем — поэлементная маска: открытое видно, помеченное нет', () => {
    const after = { ...base(), items: [{ name: 'молоко', code: '222' }] };
    const result = changes(base(), after);
    expect(result).toEqual([
      {
        path: 'items',
        from: [{ name: 'хлеб', code: '[redacted]' }],
        to: [{ name: 'молоко', code: '[redacted]' }],
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('111');
    expect(JSON.stringify(result)).not.toContain('222');
  });

  test('одинаковый помеченный лист не пишется', () => {
    expect(changes({ ...base(), pin: '1' }, { ...base(), pin: '1' })).toEqual(
      [],
    );
  });
});

describe('FieldDiff.between — state-variant и union', () => {
  const Variant = v.variant('kind', [
    v.object({
      ...BaseEntityFields,
      kind: v.literal('a'),
      secret: F.sensitive(F.string('Секрет')),
      note: v.string(),
    }),
    v.object({ ...BaseEntityFields, kind: v.literal('b'), open: v.string() }),
  ]);
  const head = {
    uuid: '7b0c1f5e-4a5b-4c8e-9a51-2f6d3e8b9c10',
    createdAt: T0,
    updatedAt: T0,
    version: 1,
  };
  const variantDiff = new FieldDiff(Variant);
  const sortedOf = (d: FieldDiff, before: object | undefined, after: object) =>
    [...d.between(before, after)].sort((a, b) => a.path.localeCompare(b.path));

  test('изменение помеченного поля ветки — redacted, значений нет', () => {
    const result = sortedOf(
      variantDiff,
      { ...head, kind: 'a', secret: 'old', note: 'n' },
      { ...head, kind: 'a', secret: 'NEW', note: 'm' },
    );
    expect(result).toEqual([
      { path: 'note', from: 'n', to: 'm' },
      { path: 'secret', redacted: true },
    ]);
    expect(JSON.stringify(result)).not.toContain('NEW');
  });

  test('созданный — помеченное поле ветки redacted', () => {
    const result = sortedOf(variantDiff, undefined, {
      ...head,
      kind: 'a',
      secret: 'NEW',
      note: 'n',
    });
    expect(result).toEqual([
      { path: 'kind', from: undefined, to: 'a' },
      { path: 'note', from: undefined, to: 'n' },
      { path: 'secret', redacted: true },
    ]);
  });

  test('смена ветки — помеченное поле прежней ветки redacted', () => {
    const result = sortedOf(
      variantDiff,
      { ...head, kind: 'a', secret: 'old', note: 'n' },
      { ...head, kind: 'b', open: 'o' },
    );
    expect(result).toContainEqual({ path: 'secret', redacted: true });
    expect(JSON.stringify(result)).not.toContain('old');
  });

  test('union объектов — поле помечено хотя бы в одной ветке: redacted', () => {
    const Union = v.union([
      v.object({ ...BaseEntityFields, secret: F.sensitive(v.string()) }),
      v.object({ ...BaseEntityFields, secret: v.number(), x: v.string() }),
    ]);
    const result = sortedOf(
      new FieldDiff(Union),
      { ...head, secret: 'old', x: 'a' },
      { ...head, secret: 'NEW', x: 'b' },
    );
    expect(result).toEqual([
      { path: 'secret', redacted: true },
      { path: 'x', from: 'a', to: 'b' },
    ]);
  });
});

describe('FieldDiff.between — object_with_rest', () => {
  const Rest = v.objectWithRest(
    { ...BaseEntityFields, title: v.string() },
    F.sensitive(v.string()),
  );
  const head = {
    uuid: '7b0c1f5e-4a5b-4c8e-9a51-2f6d3e8b9c10',
    createdAt: T0,
    updatedAt: T0,
    version: 1,
  };
  const restDiff = new FieldDiff(Rest);

  test('ключ вне entries — по схеме rest: redacted', () => {
    const result = restDiff.between(
      { ...head, title: 't', extra: 'old' },
      { ...head, title: 't', extra: 'NEW' },
    );
    expect(result).toEqual([{ path: 'extra', redacted: true }]);
  });

  test('созданный — ключ вне entries redacted', () => {
    const result = restDiff.between(undefined, { ...head, extra: 'NEW' });
    expect(result).toEqual([{ path: 'extra', redacted: true }]);
  });
});

describe('FieldDiff.between — массив поэлементно (D-86)', () => {
  const Answer = v.variant('sensitive', [
    v.object({
      sensitive: v.literal(true),
      value: F.sensitive(F.string('Значение')),
    }),
    v.object({ sensitive: v.literal(false), value: F.string('Значение') }),
  ]);
  const Form = v.object({ title: v.string(), answers: v.array(Answer) });
  const formDiff = new FieldDiff(Form);

  const before = {
    title: 'Анкета',
    answers: [
      { sensitive: true, value: 'SEC-1' },
      { sensitive: false, value: 'open-1' },
    ],
  };

  test('массив variant: меняется открытый элемент — помеченный скрыт, открытый виден', () => {
    const after = {
      ...before,
      answers: [
        { sensitive: true, value: 'SEC-1' },
        { sensitive: false, value: 'open-2' },
      ],
    };
    const result = formDiff.between(before, after);
    expect(result).toEqual([
      {
        path: 'answers',
        from: [
          { sensitive: true, value: '[redacted]' },
          { sensitive: false, value: 'open-1' },
        ],
        to: [
          { sensitive: true, value: '[redacted]' },
          { sensitive: false, value: 'open-2' },
        ],
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('SEC-1');
  });

  test('массив variant: меняется только скрытая часть элемента — redacted: изменение есть, значений нет', () => {
    const after = {
      ...before,
      answers: [
        { sensitive: true, value: 'SEC-2' },
        { sensitive: false, value: 'open-1' },
      ],
    };
    const result = formDiff.between(before, after);
    expect(result).toEqual([{ path: 'answers', redacted: true }]);
    expect(JSON.stringify(result)).not.toContain('SEC-1');
    expect(JSON.stringify(result)).not.toContain('SEC-2');
  });

  test('массив целиком из помеченных элементов — redacted: счёт не раскрывается', () => {
    const Codes = v.object({ codes: v.array(F.sensitive(F.string('Код'))) });
    const codesDiff = new FieldDiff(Codes);
    const changed = codesDiff.between(
      { codes: ['AAA'] },
      { codes: ['AAA', 'BBB'] },
    );
    expect(changed).toEqual([{ path: 'codes', redacted: true }]);
    const created = codesDiff.between(undefined, { codes: ['AAA', 'BBB'] });
    expect(created).toEqual([{ path: 'codes', redacted: true }]);
  });

  test('метка в схеме хвоста pipe элемента — помеченное скрыто, открытое видно', () => {
    const Keys = v.object({
      keys: v.array(
        v.pipe(
          v.unknown(),
          v.object({ name: v.string(), token: F.secret(v.string()) }),
        ),
      ),
    });
    const result = new FieldDiff(Keys).between(
      { keys: [{ name: 'a', token: 'TOK-1' }] },
      { keys: [{ name: 'b', token: 'TOK-1' }] },
    );
    expect(result).toEqual([
      {
        path: 'keys',
        from: [{ name: 'a', token: '[redacted]' }],
        to: [{ name: 'b', token: '[redacted]' }],
      },
    ]);
  });

  test('объект pipe с меткой в хвостовой схеме — поле целиком redacted, значений нет', () => {
    const Card = v.object({
      card: v.pipe(
        v.object({ token: v.string() }),
        v.object({ token: F.secret(v.string()) }),
      ),
    });
    const result = new FieldDiff(Card).between(
      { card: { token: 'TOK-A' } },
      { card: { token: 'TOK-B' } },
    );
    expect(result).toEqual([{ path: 'card', redacted: true }]);
  });

  test('union в элементе массива — redacted: ветку по значению не выбрать', () => {
    const Mixed = v.object({
      parts: v.array(
        v.union([
          v.object({ a: F.sensitive(v.string()) }),
          v.object({ b: v.string() }),
        ]),
      ),
    });
    const result = new FieldDiff(Mixed).between(
      { parts: [{ b: 'open-1' }] },
      { parts: [{ b: 'open-2' }] },
    );
    expect(result).toEqual([{ path: 'parts', redacted: true }]);
  });
});

describe('FieldDiff.between — служебное поле (D-125)', () => {
  const Counted = () =>
    v.object({
      ...BaseEntityFields,
      sent: F.service(F.int('Отправлено')),
      pin: F.sensitive(F.string('Пин')),
    });
  const head = {
    uuid: '7b0c1f5e-4a5b-4c8e-9a51-2f6d3e8b9c10',
    createdAt: T0,
    updatedAt: T0,
    version: 1,
  };

  test('служебное — { path, from, to }, не redacted; помеченное рядом скрыто', () => {
    const result = [
      ...new FieldDiff(Counted()).between(
        { ...head, sent: 1, pin: '1111' },
        { ...head, sent: 2, pin: '2222' },
      ),
    ].sort((a, b) => a.path.localeCompare(b.path));
    expect(result).toEqual([
      { path: 'pin', redacted: true },
      { path: 'sent', from: 1, to: 2 },
    ]);
  });
});

describe('FieldDiff.between — помеченное целиком и общие схемы веток', () => {
  const head = {
    uuid: '7b0c1f5e-4a5b-4c8e-9a51-2f6d3e8b9c10',
    createdAt: T0,
    updatedAt: T0,
    version: 1,
  };
  const Phone = F.sensitive(v.string());
  const a = v.literal('a');
  const b = v.literal('b');
  const Plain = v.object({ ...BaseEntityFields, phone: v.string() });
  const Marked = v.object({ ...BaseEntityFields, phone: Phone });

  test.each<[string, v.GenericSchema, Record<string, unknown>]>([
    [
      'ветка помечена целиком, у соседней поле под меткой',
      v.variant('k', [
        F.sensitive(v.object({ k: a, phone: v.string() })),
        v.object({ k: b, phone: Phone }),
      ]),
      { k: 'a' },
    ],
    [
      'ветка помечена целиком, у соседней поле открыто',
      v.variant('k', [
        F.sensitive(v.object({ k: a, phone: v.string() })),
        v.object({ k: b, phone: v.string() }),
      ]),
      { k: 'a' },
    ],
    ['state помечен целиком', F.sensitive(Plain), {}],
    [
      'метка в хвостовой схеме pipe у state',
      v.pipe(Plain as v.GenericSchema, Marked),
      {},
    ],
  ])('%s — значения в патче нет', (_name, schema, extra) => {
    const diff = new FieldDiff(schema);
    const before = { ...head, ...extra, phone: '+7001' };
    const after = { ...head, ...extra, phone: '+7002' };

    expect(diff.between(before, after)).toEqual([
      { path: 'phone', redacted: true },
    ]);
    const created = diff.between(undefined, after);
    expect(created).toContainEqual({ path: 'phone', redacted: true });
    expect(JSON.stringify(created)).not.toContain('+7002');
  });

  test('ветка не объект и без меток — поле объекта разбирается по частям', () => {
    const diff = new FieldDiff(
      v.union([
        v.record(v.string(), v.unknown()),
        v.object({ profile: v.object({ nick: v.string() }), phone: Phone }),
      ]),
    );

    expect(
      diff.between(
        { ...head, profile: { nick: 'x' } },
        { ...head, profile: { nick: 'y' } },
      ),
    ).toEqual([{ path: 'profile.nick', from: 'x', to: 'y' }]);
  });

  test('две ветки с одним ключом и общим массивом — массив поэлементно', () => {
    const Items = v.array(v.object({ open: v.string(), phone: Phone }));
    const diff = new FieldDiff(
      v.variant('k', [
        v.object({ k: a, items: Items }),
        v.object({ k: a, items: Items, note: v.string() }),
      ]),
    );

    expect(
      diff.between(
        { ...head, k: 'a', items: [{ open: 'x', phone: '+7001' }] },
        { ...head, k: 'a', items: [{ open: 'y', phone: '+7001' }] },
      ),
    ).toEqual([
      {
        path: 'items',
        from: [{ open: 'x', phone: '[redacted]' }],
        to: [{ open: 'y', phone: '[redacted]' }],
      },
    ]);
  });
});
