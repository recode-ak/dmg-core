import { expect, test } from 'bun:test';
import { permissions } from './permissions';
import { WebGraph } from './web-graph';
import type { NodeProps, PolicyProps } from './web-graph.types';

const leaf = (label: string): PolicyProps => ({ op: 'rule', label });
const any = (...rules: PolicyProps[]): PolicyProps => ({ op: 'anyOf', rules });
const all = (...rules: PolicyProps[]): PolicyProps => ({ op: 'allOf', rules });

function read(props: NodeProps): string[] {
  const g = new WebGraph({
    app: { name: 'a', version: '1' },
    providers: [],
    nodes: [
      {
        id: 'a/op',
        kind: 'useCase',
        label: 'Операция',
        description: '',
        props: { type: 'command', callers: ['user'], ...props },
      },
    ],
    edges: [],
  });
  return permissions(g).map((p) => `${p.mode}: ${p.roles.join(', ')}`);
}

test('роли — подписи правил, составное из одного правила — само правило', () => {
  expect(read({ policy: leaf('Читатель') })).toEqual(['one: Читатель']);
  expect(read({ policy: any(leaf('Читатель')) })).toEqual(['one: Читатель']);
  expect(read({ policy: any(leaf('А'), leaf('Б')) })).toEqual(['any: А, Б']);
  expect(read({ policy: all(leaf('А'), leaf('Б')) })).toEqual(['all: А, Б']);
  expect(read({ policy: any(leaf('А'), all(leaf('Б'), leaf('В'))) })).toEqual([
    'mixed: А, Б, В',
  ]);
});

test('без правила и без ограничений — разные ответы', () => {
  expect(read({})).toEqual(['one: Правило не названо']);
  expect(read({ policy: { op: 'allowAll' } })).toEqual([
    'one: Любой, кто вошёл',
  ]);
  expect(
    read({ policy: { op: 'allowAll' }, callers: ['guest', 'user'] }),
  ).toEqual(['one: Любой, даже гость']);
});

test('чтение и операции программы в права людей не входят', () => {
  expect(read({ type: 'query' })).toEqual([]);
  expect(read({ callers: ['system'] })).toEqual([]);
});
