import { describe, expect, test } from 'bun:test';
import { library } from '../library.test-kit';
import { addressOf, placeOf, readAddress } from './address';
import { LENSES } from './lenses';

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

  test('предмета нет — не назван; испорченный остаётся как написан, ошибки нет', () => {
    expect(readAddress('')).toEqual({ lens: '', subject: undefined });
    expect(readAddress('#map')).toEqual({ lens: 'map', subject: undefined });
    expect(readAddress('#map=')).toEqual({ lens: 'map', subject: undefined });
    expect(readAddress('#map%').lens).toBe('');
    expect(readAddress('#path=%zz')).toEqual({
      lens: 'path',
      subject: '%zz',
    });
  });
});

describe('что показать по адресу', () => {
  const g = library();
  const place = (hash: string) => {
    const { lens, ...rest } = placeOf(g, LENSES, hash) ?? {};
    return { lens: lens?.id, ...rest };
  };

  test('свой предмет — он и показан, вложенный этап тоже', () => {
    expect(place('#cascade=lib/loan/giveBack')).toEqual({
      lens: 'cascade',
      subject: 'lib/loan/giveBack',
    });
    expect(place('#path=lib/way/read').subject).toBe('lib/way/read');
  });

  test('неизвестный, чужой взгляду и испорченный — не подменяются другим', () => {
    for (const id of ['lib/loan/gone', 'ui/thanks', 'lib/loan/list', '%zz'])
      expect(place(`#cascade=${id}`)).toEqual({
        lens: 'cascade',
        subject: '',
        missing: id,
      });
  });

  test('предмет не назван — лучший у взгляда; взгляд не узнан — первый', () => {
    expect(place('#cascade')).toEqual({
      lens: 'cascade',
      subject: 'lib/loan/giveBack',
    });
    expect(place('#nope=x')).toEqual({ lens: 'map', subject: '' });
  });
});
