import { expect, test } from 'bun:test';
import { isNamed, search } from './search';
import type { WebNode } from './web-graph.types';

const node = (
  id: string,
  kind: string,
  label: string,
  props = {},
): WebNode => ({
  id,
  kind,
  label,
  description: '',
  props,
});

test('все слова запроса в названии — выше тех, где нашлась часть; при равенстве — действие', () => {
  const nodes = [
    node('s', 'story', 'Отклонить заявку в поток'),
    node('a', 'useCase', 'Отклонить заявки', { type: 'command' }),
    node('b', 'useCase', 'Отклонить заявку в поток', { type: 'command' }),
    node('e', 'event', 'Заявку решили отклонить позже'),
  ];
  const found = search(nodes, 'отклонить заявку').map((n) => n.id);
  expect(found[0]).toBe('b');
  expect(found.at(-1)).toBe('a');
});

test('имя целиком — это сам узел, часть имени — нет', () => {
  const student = node('st', 'aggregate', 'Студент');
  expect(isNamed(student, ' студент ')).toBe(true);
  expect(isNamed(student, 'сту')).toBe(false);
});
