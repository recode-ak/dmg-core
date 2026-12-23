import { expect, test } from 'bun:test';
import type { WebDocument } from './graph/web-graph.types';
import { library } from './library.test-kit';
import { WebPage } from './web-page';

const doc = library().doc;

/** Данные страницы — так, как их прочитает её код. */
function dataOf(html: string): WebDocument {
  const [, json = ''] =
    /<script type="application\/json" id="graph">(.*?)<\/script>/s.exec(html) ??
    [];
  return JSON.parse(json);
}

test('страница самодостаточна: данные, код, стили и шрифт внутри', async () => {
  const html = await new WebPage(doc).html();
  expect(html).toStartWith('<!doctype html>');
  expect(html).not.toContain('<!--');
  expect(html.match(/@font-face/g)).toHaveLength(4);
  expect(html).not.toMatch(/(src|href)="|url\((?!data:)|@import/);
  expect(dataOf(html).nodes.map((n) => n.id)).toEqual(
    doc.nodes.map((n) => n.id),
  );
});

test('тег и подстановка внутри описания остаются текстом', async () => {
  const [first] = doc.nodes;
  if (!first) throw new Error('Пустая фикстура');
  const description = '</script><script>alert(1)</script> $& <!--script-->';
  const nodes = [{ ...first, description }, ...doc.nodes.slice(1)];
  const html = await new WebPage({ ...doc, nodes }).html();
  expect(html).not.toContain('alert(1)</script>');
  expect(dataOf(html).nodes[0]?.description).toBe(description);
});

test('схемы не едут на страницу: от входа — имена и описания полей', async () => {
  const props = {
    input: {
      type: 'object',
      properties: { book: { type: 'string', description: 'Книга' }, n: {} },
    },
    output: { type: 'object' },
    type: 'command',
  };
  const node = { id: 'a', kind: 'useCase', label: 'A', description: '', props };
  const html = await new WebPage({ ...doc, nodes: [node], edges: [] }).html();
  expect(dataOf(html).nodes[0]?.props).toEqual({
    type: 'command',
    input: { properties: { book: { description: 'Книга' }, n: {} } },
  });
});
