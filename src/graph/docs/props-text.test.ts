import { describe, expect, test } from 'bun:test';
import { MarkdownText } from './markdown-text';
import { PropsText } from './props-text';

const PAYLOAD = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'Идентификатор, уникальный' },
    n: { type: 'integer' },
    note: { type: 'string', description: 'Заметка' },
  },
};

describe('PropsText.inline: описания полей схем', () => {
  test('без аргумента — «поле: тип», описаний нет', () => {
    expect(new PropsText({ payload: PAYLOAD }).inline()).toBe(
      'payload: { id: string, n: integer, note: string }',
    );
  });

  test('inline(true): «поле: тип — описание», между полями «; », поле без описания без хвоста', () => {
    expect(new PropsText({ payload: PAYLOAD }).inline(true)).toBe(
      'payload: { id: string — Идентификатор, уникальный; n: integer; note: string — Заметка }',
    );
  });

  test('скаляры при inline(true) прежние', () => {
    expect(new PropsText({ n: 1, payload: PAYLOAD }).inline(true)).toMatch(
      /^n: 1; payload: \{/,
    );
  });
});

describe('PropsText: исключаемые ключи', () => {
  test('omit убирает ключи из inline, scalars и lines', () => {
    const props = { a: 1, b: 2, payload: PAYLOAD };
    const text = new PropsText(props, ['a', 'payload']);
    expect(text.inline()).toBe('b: 2');
    expect(text.scalars()).toBe('b: 2');
    expect(text.lines(new MarkdownText(2)).join('\n')).not.toMatch(
      /`a`|`payload`/,
    );
  });

  test('все ключи исключены — раздела нет; ключа нет у узла — не ошибка', () => {
    const text = new PropsText({ a: 1 }, ['a', 'нет']);
    expect(text.lines(new MarkdownText(2))).toEqual([]);
    expect(text.inline()).toBe('');
  });
});

/** Свойства ребра идут через `inline()`: умолчания отсеиваются и там. */
describe('PropsText: значения по умолчанию', () => {
  test('inline: false, [] и {} опущены, ненулевое и 0 — на месте', () => {
    expect(
      new PropsText({ off: false, tags: [], meta: {}, days: 3 }).inline(),
    ).toBe('days: 3');
    expect(new PropsText({ n: 0, on: true }).inline()).toBe('n: 0; on: true');
  });

  test('inline: только умолчания — пустая строка', () => {
    expect(new PropsText({ off: false, tags: [], meta: {} }).inline()).toBe('');
  });

  test('scalars: false и [] опущены, остальные скаляры — на месте', () => {
    expect(
      new PropsText({
        off: false,
        tags: [],
        labels: ['a', 'b'],
        n: 0,
      }).scalars(),
    ).toBe('labels: a, b; n: 0');
  });
});
