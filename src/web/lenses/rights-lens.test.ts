import { expect, test } from 'bun:test';
import { WebGraph } from '../graph/web-graph';
import { rightsLens } from './rights-lens';

const operation = (id: string) => ({
  id,
  kind: 'useCase',
  label: id,
  description: '',
  props: {
    type: 'command',
    callers: ['user'],
    policy: { op: 'rule', label: 'Хранитель' },
  },
});
const plain = (id: string, kind: string) => ({
  id,
  kind,
  label: id,
  description: '',
  props: {},
});

test('права: действие без своей кнопки говорит об этом на карточке', () => {
  const g = new WebGraph({
    app: { name: 'a', version: '1' },
    providers: [],
    nodes: [
      operation('pressed'),
      operation('idle'),
      operation('follower'),
      plain('s', 'story'),
      plain('s/button', 'action'),
    ],
    edges: [
      { kind: 'invokes', from: 's/button', to: 'pressed' },
      { kind: 'calls', from: 'pressed', to: 'follower' },
    ],
  });
  const { scene } = rightsLens.build(
    {
      g,
      measure: (text, px) => text.length * px * 0.45,
      dev: false,
      expanded: new Set(),
    },
    '',
  );
  const subOf = (key: string) => scene.nodes.find((n) => n.key === key)?.sub;
  expect(subOf('idle')).toBe('кнопки пока нет');
  expect(subOf('follower')).toBe('следом за другим действием');
  expect(subOf('pressed')).toBeUndefined();
});
