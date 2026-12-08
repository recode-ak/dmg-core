import { describe, expect, expectTypeOf, it } from 'bun:test';
import * as v from 'valibot';
import { toJsonSchema } from '../schema/json-schema';
import { SensitiveMask } from '../schema/sensitive-mask';
import { BaseEntityFields, F, withEntityDefaults } from './fields';

const UUID = '0b6f8a52-3c1e-4d5a-9a43-1f7e2b9c8d10';

function descriptionOf(schema: v.GenericSchema): string | undefined {
  return v.getDescription(schema);
}

describe('F.timestamp', () => {
  const field = F.timestamp('создания');

  it('читает число как есть', () => {
    expect(v.parse(field, 1_700_000_000_000)).toBe(1_700_000_000_000);
  });

  it('принимает ноль', () => {
    expect(v.parse(field, 0)).toBe(0);
  });

  it('отвергает ISO без зоны', () => {
    expect(v.safeParse(field, '2026-10-19T10:00').success).toBe(false);
  });

  it('отвергает ISO с зоной', () => {
    expect(v.safeParse(field, '2026-10-19T10:00:00.000Z').success).toBe(false);
  });

  it('отвергает произвольную строку', () => {
    expect(v.safeParse(field, 'вчера').success).toBe(false);
  });

  it('отвергает числовую строку', () => {
    expect(v.safeParse(field, '1700000000000').success).toBe(false);
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
    ['отрицательное', -1],
    ['дробное', 1.5],
  ])('отвергает %s', (_name, value) => {
    expect(v.safeParse(field, value).success).toBe(false);
  });

  it('описание из метки', () => {
    expect(descriptionOf(field)).toBe('Время создания');
  });
});

describe('F.uuid', () => {
  it('принимает UUID, отклоняет прочее, описание из метки', () => {
    const field = F.uuid('задачи');
    expect(v.parse(field, UUID)).toBe(UUID);
    expect(v.safeParse(field, 'x').success).toBe(false);
    expect(descriptionOf(field)).toBe('Идентификатор задачи');
  });
});

describe('простые поля', () => {
  it('метка становится описанием', () => {
    expect(descriptionOf(F.string('Название'))).toBe('Название');
    expect(descriptionOf(F.int('Порядок'))).toBe('Порядок');
    expect(descriptionOf(F.boolean('Выполнена'))).toBe('Выполнена');
    expect(descriptionOf(F.picklist(['a', 'b'], 'Статус'))).toBe('Статус');
  });

  it('F.string отклоняет пустую строку, F.int — дробь', () => {
    expect(v.safeParse(F.string('Название'), '').success).toBe(false);
    expect(v.safeParse(F.int('Порядок'), 1.5).success).toBe(false);
  });
});

describe('F.expectedVersion (D-57)', () => {
  const schema = v.object({ expectedVersion: F.expectedVersion('задачи') });

  it('целое ≥ 0 принимается как есть', () => {
    expect(v.parse(schema, { expectedVersion: 0 })).toEqual({
      expectedVersion: 0,
    });
    expect(v.parse(schema, { expectedVersion: 3 })).toEqual({
      expectedVersion: 3,
    });
  });

  it('необязательное: без поля — undefined, без подстановки', () => {
    const parsed = v.parse(schema, {});
    expect(parsed).toEqual({});
    expect('expectedVersion' in parsed).toBe(false);
  });

  it('отклоняет отрицательное, дробное и строку', () => {
    for (const value of [-1, 1.5, '1']) {
      expect(v.safeParse(schema, { expectedVersion: value }).success).toBe(
        false,
      );
    }
  });

  it('описание — из метки поля', () => {
    expect(descriptionOf(F.expectedVersion('задачи'))).toBe(
      'Версия задачи, которую видел клиент',
    );
  });
});

describe('BaseEntityFields', () => {
  it('uuid, createdAt, updatedAt; version без значения — 0', () => {
    const entity = v.object({ ...BaseEntityFields });
    const parsed = v.parse(entity, {
      uuid: UUID,
      createdAt: Date.UTC(2026, 9, 19, 10, 0),
      updatedAt: 5,
    });
    expect(parsed).toEqual({
      uuid: UUID,
      createdAt: Date.UTC(2026, 9, 19, 10, 0),
      updatedAt: 5,
      version: 0,
    });
  });
});

describe('withEntityDefaults', () => {
  const entity = withEntityDefaults(v.object({ ...BaseEntityFields }));
  const legacy = { uuid: UUID, createdAt: Date.UTC(2026, 9, 19, 10, 0) };

  it('запись без updatedAt читается как updatedAt = createdAt', () => {
    expect(v.parse(entity, legacy).updatedAt).toBe(
      Date.UTC(2026, 9, 19, 10, 0),
    );
  });

  it('updatedAt из записи не меняется', () => {
    expect(v.parse(entity, { ...legacy, updatedAt: 5 }).updatedAt).toBe(5);
  });

  it('Standard Schema тоже применяет фолбэк', () => {
    const res = entity['~standard'].validate(legacy);
    expect('value' in res && res.value.updatedAt).toBe(
      Date.UTC(2026, 9, 19, 10, 0),
    );
  });

  it('без createdAt — ошибка схемы, не подстановка', () => {
    expect(v.safeParse(entity, { uuid: UUID }).success).toBe(false);
  });

  it('вид схемы, поля и JSON Schema — как у исходной', () => {
    const source = v.object({ ...BaseEntityFields });
    const wrapped = withEntityDefaults(source);
    expect(wrapped.type).toBe('object');
    expect(wrapped.entries).toBe(source.entries);
    expect(toJsonSchema(wrapped)).toEqual(toJsonSchema(source));
  });

  it('ключ updatedAt со значением undefined — фолбэк', () => {
    expect(v.parse(entity, { ...legacy, updatedAt: undefined }).updatedAt).toBe(
      Date.UTC(2026, 9, 19, 10, 0),
    );
  });

  it('updatedAt: null — ошибка схемы, не подстановка', () => {
    expect(v.safeParse(entity, { ...legacy, updatedAt: null }).success).toBe(
      false,
    );
  });

  it('возвращает копию: исходная схема фолбэк не получает', () => {
    const source = v.object({ ...BaseEntityFields });
    expect(withEntityDefaults(source)).not.toBe(source);
    expect(v.safeParse(source, legacy).success).toBe(false);
  });

  it('схема, собранная заново из entries, фолбэк теряет', () => {
    const rebuilt = v.object({ ...entity.entries });
    expect(v.safeParse(rebuilt, legacy).success).toBe(false);
  });
});

describe('withEntityDefaults: производные схемы', () => {
  const entity = withEntityDefaults(
    v.object({ ...BaseEntityFields, name: F.string('Имя') }),
  );
  const legacy = { uuid: UUID, createdAt: 7, name: 'x' };

  it('v.pipe и v.array сохраняют фолбэк', () => {
    const piped = v.pipe(
      entity,
      v.check(() => true),
    );
    expect(v.parse(piped, legacy).updatedAt).toBe(7);
    expect(v.parse(v.array(entity), [legacy])[0]?.updatedAt).toBe(7);
  });

  it('v.pick проверяет только выбранные поля', () => {
    const picked = v.pick(entity, ['name']);
    expect(v.parse(picked, { name: 'x' })).toEqual({ name: 'x' });
    const res = picked['~standard'].validate({ name: 'x' });
    expect('issues' in res).toBe(false);
    expect('value' in res && res.value).toEqual({ name: 'x' });
  });

  it('v.omit проверяет оставшиеся поля и сохраняет фолбэк', () => {
    const omitted = v.omit(entity, ['uuid']);
    const { uuid: _, ...rest } = legacy;
    expect(v.parse(omitted, rest).updatedAt).toBe(7);
  });

  it('v.partial: поля необязательны, фолбэк сохраняется', () => {
    const partial = v.partial(entity);
    expect(v.parse(partial, {})).toEqual({});
    expect(v.parse(partial, { createdAt: 7 }).updatedAt).toBe(7);
  });

  it('strictObject без поля updatedAt — фолбэк не добавляет лишний ключ', () => {
    const strict = withEntityDefaults(v.strictObject({ ...BaseEntityFields }));
    const picked = v.pick(strict, ['createdAt']);
    expect(v.parse(picked, { createdAt: 7 })).toEqual({ createdAt: 7 });
  });
});

describe('JSON Schema', () => {
  it('все поля конвертируются, описания сохраняются', () => {
    const schema = v.object({
      ...BaseEntityFields,
      title: F.string('Название'),
      order: F.int('Порядок'),
      done: F.boolean('Выполнена'),
      status: F.picklist(['open', 'closed'], 'Статус'),
    });
    const json = toJsonSchema(schema);
    expect(json.properties?.createdAt).toMatchObject({
      description: 'Время создания',
    });
    expect(json.properties?.uuid).toMatchObject({ format: 'uuid' });
  });
});

describe('F.secret (D-116)', () => {
  it('разбор не меняется: тот же выход, те же отказы', () => {
    const schema = F.secret(F.string('Пароль'));
    expect(v.parse(schema, 'пароль-42')).toBe('пароль-42');
    expect(v.safeParse(schema, '').success).toBe(false);
  });

  it('тип выхода — тип исходной схемы', () => {
    const schema = F.secret(F.int('Пин'));
    expectTypeOf<v.InferOutput<typeof schema>>().toEqualTypeOf<number>();
  });

  it('маска лога скрывает значение, как у F.sensitive', () => {
    const schema = v.object({ code: F.secret(F.string('Пароль')) });
    const mask = new SensitiveMask();
    expect(mask.apply(schema, { code: 'x' })).toEqual({ code: '[redacted]' });
    expect(mask.containsSensitive(schema)).toBe(true);
  });

  it('JSON Schema поля несёт secret и sensitive, подсказка сохраняется', () => {
    const json = toJsonSchema(
      v.object({
        code: F.secret(F.string('Пароль', { hint: 'Не короче 8 символов' })),
      }),
    );
    expect(json.properties?.code).toMatchObject({
      secret: true,
      sensitive: true,
      hint: 'Не короче 8 символов',
    });
  });
});

describe('F.service (D-125)', () => {
  it('разбор не меняется: те же значения и те же отказы', () => {
    const plain = F.timestamp('x');
    const schema = F.service(plain);
    expect(v.parse(schema, 1)).toBe(1);
    for (const bad of [-1, 'вчера']) {
      expect(v.safeParse(schema, bad).success).toBe(
        v.safeParse(plain, bad).success,
      );
    }
  });

  it('тип выхода — тип исходной схемы', () => {
    const schema = F.service(F.int('Счётчик'));
    expectTypeOf<v.InferOutput<typeof schema>>().toEqualTypeOf<number>();
  });

  it('JSON Schema поля несёт service, без sensitive и secret; описание сохраняется', () => {
    const field = toJsonSchema(v.object({ n: F.service(F.int('Счётчик')) }))
      .properties?.n;
    expect(field).toMatchObject({ service: true, description: 'Счётчик' });
    expect(field).not.toHaveProperty('sensitive');
    expect(field).not.toHaveProperty('secret');
  });

  it.each([
    [
      'F.service(F.sensitive(x))',
      () => F.service(F.sensitive(F.string('Поле'))),
    ],
    [
      'F.sensitive(F.service(x))',
      () => F.sensitive(F.service(F.string('Поле'))),
    ],
  ])('комбинация %s несёт оба ключа', (_, field) => {
    expect(toJsonSchema(v.object({ f: field() })).properties?.f).toMatchObject({
      service: true,
      sensitive: true,
    });
  });

  it('пример у служебного поля допустим (в отличие от F.sensitive)', () => {
    expect(() => F.service(F.string('Поле', { example: 'a' }))).not.toThrow();
  });
});

describe('F.sensitive и F.secret: примера у поля нет (D-119)', () => {
  const secretOrSensitive = [
    ['F.sensitive', F.sensitive],
    ['F.secret', F.secret],
  ] as const;

  it.each(secretOrSensitive)(
    '%s бросает, если у поля есть example',
    (_, mark) => {
      expect(() => mark(F.string('Поле', { example: 'e' }))).toThrow(/example/);
    },
  );

  it.each(secretOrSensitive)('%s видит example под обёрткой', (_, mark) => {
    expect(() => mark(v.optional(F.string('Поле', { example: 'e' })))).toThrow(
      /example/,
    );
  });

  it.each(secretOrSensitive)(
    'F.meaning с example поверх %s бросает, порядок вызова не важен',
    (_, mark) => {
      expect(() => F.meaning(mark(F.string('Поле')), { example: 'e' })).toThrow(
        /example/,
      );
      expect(() =>
        F.meaning(v.optional(mark(F.string('Поле'))), { example: 'e' }),
      ).toThrow(/example/);
    },
  );

  it('F.meaning с example на объекте с чувствительным ребёнком бросает', () => {
    const object = v.object({ phone: F.sensitive(F.string('Телефон')) });
    expect(() => F.meaning(object, { example: 'e' })).toThrow(/example/);
  });

  it('F.meaning с label и hint на объекте с чувствительным ребёнком проходит', () => {
    const object = v.object({ phone: F.sensitive(F.string('Телефон')) });
    expect(() =>
      F.meaning(object, { label: 'Контакты', hint: 'H' }),
    ).not.toThrow();
  });

  it.each(secretOrSensitive)(
    '%s с label и hint проходит в любом порядке',
    (_, mark) => {
      const meaning = { label: 'Подпись', hint: 'Подсказка' };
      expect(() => mark(F.string('Поле', meaning))).not.toThrow();
      expect(() => F.meaning(mark(F.string('Поле')), meaning)).not.toThrow();
      expect(() => mark(F.meaning(F.string('Поле'), meaning))).not.toThrow();
    },
  );

  it('F.sensitive с подсказкой: sensitive и hint в JSON Schema, примера нет', () => {
    const json = toJsonSchema(
      v.object({
        phone: F.sensitive(F.string('Телефон', { hint: 'В любом формате' })),
      }),
    );
    expect(json.properties?.phone).toMatchObject({
      sensitive: true,
      hint: 'В любом формате',
    });
    expect(json.properties?.phone).not.toHaveProperty('examples');
    expect(json.properties?.phone).not.toHaveProperty('example');
  });
});
