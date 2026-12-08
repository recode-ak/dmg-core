import { describe, expect, test } from 'bun:test';
import { PropsText } from './props-text';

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
