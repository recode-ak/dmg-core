import { describe, expect, test } from 'bun:test';
import { layered, longestRanks, spread, wrap } from './layout';

describe('раскладки', () => {
  test('spread разводит наложения и держит середину', () => {
    expect(
      spread(
        [
          { size: 10, want: 0 },
          { size: 10, want: 0 },
        ],
        2,
      ),
    ).toEqual([-6, 6]);
    expect(
      spread(
        [
          { size: 10, want: 0 },
          { size: 10, want: 50 },
        ],
        2,
      ),
    ).toEqual([0, 50]);
  });

  test('в колонке узлы не накладываются', () => {
    const boxes = ['a', 'b', 'c', 'd'].map((key, i) => ({
      key,
      w: 10,
      h: 10,
      rank: i === 0 ? 0 : 1,
    }));
    const { at } = layered(
      boxes,
      ['b', 'c', 'd'].map((to) => ({ from: 'a', to })),
      { gapX: 5, gapY: 3 },
    );
    const ys = ['b', 'c', 'd']
      .map((k) => at.get(k)?.y ?? 0)
      .sort((p, q) => p - q);
    expect((ys[1] ?? 0) - (ys[0] ?? 0)).toBeGreaterThanOrEqual(13);
    expect((ys[2] ?? 0) - (ys[1] ?? 0)).toBeGreaterThanOrEqual(13);
  });

  test('круг не зацикливает ранги', () => {
    const pairs = [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
      { from: 'c', to: 'a' },
    ];
    expect([...longestRanks(['a', 'b', 'c'], pairs).values()]).toEqual([
      0, 1, 2,
    ]);
  });

  test('wrap переносит по словам и обрезает многоточием', () => {
    expect(wrap('раз два три', 7, 2, (s) => s.length)).toEqual([
      'раз два',
      'три',
    ]);
    expect(wrap('раз два три четыре', 7, 1, (s) => s.length)).toEqual([
      'раз дв…',
    ]);
  });

  test('wrap не отрывает число за неразрывным пробелом', () => {
    expect(wrap('раз два\u00a0·\u00a03', 8, 2, (s) => s.length)).toEqual([
      'раз',
      'два\u00a0·\u00a03',
    ]);
  });
});
