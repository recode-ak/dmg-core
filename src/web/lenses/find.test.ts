import { expect, test } from 'bun:test';
import { WebGraph } from '../graph/web-graph';
import { findPlaces } from './find';
import { lensesFor } from './lenses';

const g = new WebGraph({
  app: { name: 'a', version: '1' },
  providers: [],
  nodes: [
    {
      id: 'ban',
      kind: 'useCase',
      label: 'Исключить',
      description: '',
      props: {
        type: 'command',
        callers: ['user'],
        policy: { op: 'rule', label: 'Модератор' },
      },
    },
    { id: 'j', kind: 'job', label: 'Сверка', description: '', props: {} },
  ],
  edges: [],
});
const found = (query: string) =>
  findPlaces(g, lensesFor(g), query).map((p) => [p.lens.id, p.key, p.label]);

test('роль ведёт в «Кому что можно», даже в другом падеже', () => {
  expect(found('модератор')).toEqual([
    ['rights', 'role:Модератор', 'Модератор'],
  ]);
  expect(found('модератора')).toHaveLength(1);
});

test('взгляд находится по своим словам и по вопросу', () => {
  expect(found('ночь').map(([id]) => id)).toEqual(['schedule']);
  expect(found('права').map(([id]) => id)).toEqual(['rights']);
  expect(found('жираф')).toEqual([]);
});
