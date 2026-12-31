import { expect, test } from 'bun:test';
import { nameOf } from './named';
import type { Scene } from './scene.types';

const scene = {
  nodes: [
    { key: 'a', title: 'Завершить шаг' },
    { key: 'n', title: '42' },
  ],
  bands: [{ key: 'app', title: 'Polis' }],
  edges: [
    { key: 'e', from: 'a', to: 'app', grip: 'n' },
    { key: 'lost', from: 'a', to: 'нет' },
  ],
} as unknown as Scene;

test('узел и рамка называются своим именем', () => {
  expect(nameOf(scene, 'a')).toBe('Завершить шаг');
  expect(nameOf(scene, 'app')).toBe('Polis');
});

test('линия и число на ней — концами линии', () => {
  expect(nameOf(scene, 'e')).toBe('«Завершить шаг» → «Polis»');
  expect(nameOf(scene, 'n')).toBe('«Завершить шаг» → «Polis»');
});

test('конца на рисунке нет — ключом; ничего нет — нечего и назвать', () => {
  expect(nameOf(scene, 'lost')).toBe('«Завершить шаг» → «нет»');
  expect(nameOf(scene, 'другое')).toBeUndefined();
});
