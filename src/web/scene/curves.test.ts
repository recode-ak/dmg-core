import { expect, test } from 'bun:test';
import { away } from './curves';
import type { Point } from './scene.types';

test('до линии — по отрезку, а не до ближайшей из её точек', () => {
  const line: Point[] = [
    [0, 0],
    [100, 0],
    [100, 50],
  ];
  expect(away([50, 7], line)).toBe(7);
  expect(away([130, 90], line)).toBe(50);
  expect(away([3, 4], [[0, 0]])).toBe(5);
  expect(away([3, 4], [])).toBe(Number.POSITIVE_INFINITY);
});
