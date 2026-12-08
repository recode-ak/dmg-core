import { describe, expect, test } from 'bun:test';
import { MarkText } from './mark-text';
import type { JsonObject } from './schema-text.types';

// Метки поля из JSON Schema (D-125): собственные и «внутри». Контракт
// `F.*` → ключи JSON Schema закреплён в `fields.test.ts`, здесь вход — руками.

const cell = (field: JsonObject) => new MarkText(field).cell();

describe('MarkText.cell: собственные метки', () => {
  test.each([
    ['чувствительное', { type: 'string', sensitive: true }, 'чувствительное'],
    [
      'секрет несёт sensitive — пишется одно слово «секрет»',
      { type: 'string', secret: true, sensitive: true },
      'секрет',
    ],
    ['секрет без sensitive', { type: 'string', secret: true }, 'секрет'],
    ['служебное поле — ячейка пуста', { type: 'integer', service: true }, ''],
    [
      'служебное и чувствительное — «чувствительное»',
      { type: 'string', service: true, sensitive: true },
      'чувствительное',
    ],
    ['без меток', { type: 'string', description: 'Имя' }, ''],
  ])('%s', (_, field, expected) => {
    expect(cell(field)).toBe(expected);
  });
});

describe('MarkText.isService', () => {
  test('собственная метка service — да', () => {
    expect(new MarkText({ type: 'integer', service: true }).isService()).toBe(
      true,
    );
  });

  test('чувствительное, обычное и метка только внутри — нет', () => {
    expect(new MarkText({ sensitive: true }).isService()).toBe(false);
    expect(new MarkText({ type: 'string' }).isService()).toBe(false);
    expect(
      new MarkText({
        type: 'object',
        properties: { n: { service: true } },
      }).isService(),
    ).toBe(false);
  });
});

describe('MarkText.cell: метки внутри', () => {
  const inner = { type: 'integer', service: true };

  test.each([
    [
      'объект',
      { type: 'object', properties: { n: inner } },
      'внутри: служебное',
    ],
    [
      'массив: items — схема',
      { type: 'array', items: inner },
      'внутри: служебное',
    ],
    [
      'массив: items — список (кортеж)',
      { type: 'array', items: [{ type: 'string' }, inner] },
      'внутри: служебное',
    ],
    [
      'prefixItems',
      { type: 'array', prefixItems: [inner] },
      'внутри: служебное',
    ],
    [
      'словарь: additionalProperties',
      { type: 'object', additionalProperties: { sensitive: true } },
      'внутри: чувствительное',
    ],
    [
      'anyOf',
      {
        anyOf: [
          { type: 'string' },
          { type: 'object', properties: { s: { secret: true } } },
        ],
      },
      'внутри: секрет',
    ],
    ['oneOf', { oneOf: [inner, { type: 'string' }] }, 'внутри: служебное'],
    ['allOf', { allOf: [{ sensitive: true }] }, 'внутри: чувствительное'],
    [
      'глубокая вложенность',
      {
        type: 'array',
        items: {
          type: 'object',
          properties: { a: { type: 'array', items: inner } },
        },
      },
      'внутри: служебное',
    ],
  ])('%s', (_, field, expected) => {
    expect(cell(field)).toBe(expected);
  });

  test('набор — через «, » в порядке секрет, чувствительное, служебное', () => {
    const field = {
      type: 'object',
      properties: {
        a: { service: true },
        b: { sensitive: true },
        c: { secret: true, sensitive: true },
      },
    };
    expect(cell(field)).toBe('внутри: секрет, чувствительное, служебное');
  });

  test('секрет внутри поглощает чувствительное того же поля', () => {
    const field = {
      type: 'object',
      properties: { c: { secret: true, sensitive: true } },
    };
    expect(cell(field)).toBe('внутри: секрет');
  });
});

describe('MarkText.cell: что меткой не считается', () => {
  test.each(['secret', 'sensitive', 'service'])(
    'поле с именем «%s» в properties — имя, а не метка',
    (name) => {
      const field = {
        type: 'object',
        properties: { [name]: { type: 'string' } },
      };
      expect(cell(field)).toBe('');
      expect(new MarkText(field).isService()).toBe(false);
    },
  );

  test('метка не булева («yes», false, 1) — не метка', () => {
    expect(cell({ type: 'string', sensitive: 'yes' })).toBe('');
    expect(cell({ type: 'string', secret: false })).toBe('');
    expect(cell({ type: 'string', service: 1 })).toBe('');
    expect(new MarkText({ service: 'yes' }).isService()).toBe(false);
    expect(cell({ type: 'array', items: { sensitive: 'yes' } })).toBe('');
  });
});
