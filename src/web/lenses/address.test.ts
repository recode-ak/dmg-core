import { describe, expect, test } from 'bun:test';
import { addressOf, readAddress } from './address';

/** Хеш таким, каким его вернёт `location.hash`. */
const seen = (hash: string): string => new URL(hash, 'file:///graph.html').hash;

describe('адрес страницы', () => {
  for (const id of [
    'lib/loan/giveBack',
    'уроки/студент начал',
    'a=b/c#d?e&f%20',
    `<"'\`>`,
  ]) {
    test(`${id}: браузер адрес не меняет, разбор отдаёт тот же id`, () => {
      const hash = addressOf('path', id);
      expect(seen(hash)).toBe(hash);
      expect(readAddress(hash)).toEqual({ lens: 'path', subject: id });
    });
  }

  test('обычный id читается в адресе как есть', () => {
    expect(addressOf('cascade', 'lib/loan/giveBack')).toBe(
      '#cascade=lib/loan/giveBack',
    );
    expect(addressOf('map', '')).toBe('#map');
  });

  test('предмета нет или адрес испорчен — предмет не назван, ошибки нет', () => {
    expect(readAddress('')).toEqual({ lens: '', subject: undefined });
    expect(readAddress('#map')).toEqual({ lens: 'map', subject: undefined });
    expect(readAddress('#map=')).toEqual({ lens: 'map', subject: undefined });
    expect(readAddress('#map%').lens).toBe('');
    expect(readAddress('#path=%zz')).toEqual({
      lens: 'path',
      subject: undefined,
    });
  });
});
