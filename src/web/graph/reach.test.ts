import { describe, expect, test } from 'bun:test';
import { changers } from './changers';
import { hasInterface, isPressed, isUsed } from './entries';
import { gaps } from './gaps';
import { processModel, staysOf } from './process-model';
import { stageWork } from './stage-work';
import { WebGraph } from './web-graph';
import type { NodeProps, WebNode } from './web-graph.types';

const node = (id: string, kind: string, props: NodeProps = {}): WebNode => {
  const parent = id.split('/').slice(0, -1).join('/');
  return {
    id,
    kind,
    label: id,
    description: '',
    ...(parent ? { parent } : {}),
    props,
  };
};
const command: NodeProps = { type: 'command', callers: ['user'] };
const graph = (
  nodes: readonly WebNode[],
  edges: readonly (readonly [string, string, string])[],
): WebGraph =>
  new WebGraph({
    app: { name: 'a', version: '1' },
    providers: [],
    nodes,
    edges: edges.map(([from, kind, to]) => ({ from, kind, to })),
  });

describe('интерфейс чужого поставщика', () => {
  const g = graph(
    [
      node('open', 'useCase', command),
      node('alone', 'useCase', command),
      node('opened', 'event'),
      node('page', 'page'),
    ],
    [
      ['page', 'uses', 'open'],
      ['page', 'listens', 'opened'],
      ['open', 'emits', 'opened'],
    ],
  );

  test('незнакомая связь — тоже обращение, состав и публикация — нет', () => {
    expect([isUsed(g, 'open'), isPressed(g, 'open')]).toEqual([true, true]);
    expect([isUsed(g, 'opened'), isUsed(g, 'alone')]).toEqual([true, false]);
    expect(hasInterface(g)).toBe(true);
    expect(hasInterface(graph([node('open', 'useCase', command)], []))).toBe(
      false,
    );
  });

  test('обрывы называют только то, к чему не обращается никто', () => {
    const found = gaps(g).flatMap((gap) => gap.nodes.map((n) => n.id));
    expect(found).toContain('alone');
    expect(found).not.toContain('open');
    expect(found).not.toContain('opened');
  });
});

test('этап видит то, что следует через вызов, и называет, через какой', () => {
  const g = graph(
    [
      node('way', 'process', { stages: ['go'] }),
      node('way/go', 'processStage', { next: [] }),
      node('start', 'useCase', command),
      node('openTask', 'useCase', { type: 'command', callers: ['system'] }),
      node('own', 'aggregate'),
      node('task', 'aggregate'),
      node('opened', 'event'),
      node('letter', 'notification'),
    ],
    [
      ['way/go', 'performs', 'start'],
      ['start', 'touches', 'own'],
      ['start', 'calls', 'openTask'],
      ['openTask', 'touches', 'task'],
      ['openTask', 'emits', 'opened'],
      ['letter', 'notifiedBy', 'opened'],
    ],
  );
  const [act] = stageWork(g, 'way/go');
  expect(act?.data.map((d) => [d.node.id, d.via?.id])).toEqual([
    ['own', undefined],
    ['task', 'openTask'],
  ]);
  expect(act?.notes.map((n) => [n.node.id, n.via?.id, n.maybe])).toEqual([
    ['letter', 'openTask', false],
  ]);
});

test('исход вложенного пути, который возвращает на свой этап, не теряется', () => {
  const g = graph(
    [
      node('way', 'process', { stages: ['read', 'end'] }),
      node('way/read', 'processStage', {
        next: [{ when: 'дочитал', to: 'end' }],
        nested: [
          {
            process: 'pause',
            outcomes: [
              { name: 'resumed', to: 'read' },
              { name: 'gone', to: 'end' },
            ],
          },
        ],
      }),
      node('way/end', 'processStage', { next: [] }),
      node('pause', 'process', {
        stages: [],
        outcomes: [
          { name: 'resumed', label: 'Вернулся' },
          { name: 'gone', label: 'Ушёл' },
        ],
      }),
    ],
    [['way/read', 'nests', 'pause']],
  );
  const model = processModel(g, 'way');
  if (!model) throw new Error('Пути нет');
  expect(
    [...staysOf(model)].map(([stage, stays]) => [
      stage,
      stays.map((s) => [s.nested.id, s.when]),
    ]),
  ).toEqual([['way/read', [['pause', ['Вернулся']]]]]);
});

test('кто только просматривает — не среди тех, кто меняет', () => {
  const g = graph(
    [
      node('data', 'aggregate'),
      node('look', 'job'),
      node('fix', 'useCase', { type: 'command', callers: ['system'] }),
    ],
    [
      ['look', 'touches', 'data'],
      ['fix', 'touches', 'data'],
    ],
  );
  const { people, program, viewers } = changers(g, 'data');
  const ids = [people, program, viewers].map((all) =>
    all.map((c) => c.operation.id),
  );
  expect(ids).toEqual([[], ['fix'], ['look']]);
});
