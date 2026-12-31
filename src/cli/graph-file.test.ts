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
});
