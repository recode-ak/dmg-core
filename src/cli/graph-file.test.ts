import { describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { useTempDir } from '#core/testing/index';
import { GraphFile } from './graph-file';

const temp = useTempDir('dmg-core-graph-file-');

const GRAPH = {
  format: 1,
  app: { name: 'demo', version: '1.0.0' },
  providers: [],
  nodes: [],
  edges: [],
};

function read(text?: string) {
  if (text !== undefined) writeFileSync(temp().file('g.json'), text);
  return new GraphFile(temp().path).read('g.json');
}

describe('GraphFile', () => {
  test('документ формата 1 читается', async () => {
    expect(await read(JSON.stringify(GRAPH))).toEqual({
      ok: true,
      graph: GRAPH,
    });
  });

  test.each([
    [undefined, 'нет файла g.json'],
    ['{', 'g.json — не JSON'],
    [
      '{"format":2}',
      'g.json — не документ графа формата 1; собери его dmg-core graph',
    ],
  ])('отказ называет файл: %j', async (text, reason) => {
    expect(await read(text)).toEqual({ ok: false, reason });
  });

  const full = {
    ...GRAPH,
    providers: [
      {
        name: 'p',
        nodeKinds: [{ kind: 'n', label: 'N' }],
        edgeKinds: [{ kind: 'e', label: 'E' }],
      },
    ],
    nodes: [{ id: 'a', kind: 'n', label: 'A', description: '', props: {} }],
    edges: [{ kind: 'e', from: 'a', to: 'a' }],
  };

  test('полный документ читается', async () => {
    expect(await read(JSON.stringify(full))).toMatchObject({ ok: true });
  });

  const [node] = full.nodes;
  const [edge] = full.edges;
  const [provider] = full.providers;
  test.each([
    ['не объект', null],
    ['массив', [full]],
    ['строка', 'graph'],
    ['другой формат', { ...full, format: 2 }],
    ['props списком', { ...full, nodes: [{ ...node, props: [] }] }],
    ['нет версии', { ...full, app: { name: 'demo' } }],
    ...['id', 'kind', 'label', 'description', 'props'].map(
      (field) =>
        [
          `узел без ${field}`,
          { ...full, nodes: [{ ...node, [field]: 1 }] },
        ] as const,
    ),
    ...['kind', 'from', 'to'].map(
      (field) =>
        [
          `связь без ${field}`,
          { ...full, edges: [{ ...edge, [field]: 1 }] },
        ] as const,
    ),
    ['nodes не список', { ...full, nodes: {} }],
    ['поставщик без имени', { ...full, providers: [{ ...provider, name: 1 }] }],
    ...['kind', 'label'].map(
      (field) =>
        [
          `вид без ${field}`,
          {
            ...full,
            providers: [{ ...provider, nodeKinds: [{ [field]: 'x' }] }],
          },
        ] as const,
    ),
  ])('не документ графа: %s', async (_, value) => {
    expect(await read(JSON.stringify(value))).toMatchObject({ ok: false });
  });
});
