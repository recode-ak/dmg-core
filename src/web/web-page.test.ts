import { expect, test } from 'bun:test';
import { audiences } from './graph/audiences';
import { WebGraph } from './graph/web-graph';
import type { WebDocument } from './graph/web-graph.types';
import { factsOf } from './lenses/node-facts';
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

/** Свойства одного узла после поездки на страницу. */
async function propsOf(props: object, kind = 'x'): Promise<unknown> {
  const node = { id: 'a', kind, label: 'A', description: '', props };
  const html = await new WebPage({ ...doc, nodes: [node], edges: [] }).html();
  return dataOf(html).nodes[0]?.props;
}

test('схемы не едут и из глубины: выходы и сообщения экрана', async () => {
  const schema = { type: 'object', properties: { id: { type: 'string' } } };
  expect(
    await propsOf({
      exits: [{ name: 'done', data: schema }],
      notes: [{ name: 'ok', data: { oneOf: [schema] } }],
      locals: [{ name: 'find', input: { ...schema, $schema: 'x' } }],
      transitions: { data: { from: ['a'], to: 'b' } },
    }),
  ).toEqual({
    exits: [{ name: 'done' }],
    notes: [{ name: 'ok' }],
    locals: [{ name: 'find' }],
    transitions: { data: { from: ['a'], to: 'b' } },
  });
});

test('вход вариантами и вход-соответствие не пропадают', async () => {
  const variant = (name: string, description: string) => ({
    type: 'object',
    properties: { [name]: { type: 'string', description } },
  });
  const oneOf = [variant('wishId', 'Желание'), variant('courseId', 'Курс')];
  expect(await propsOf({ input: { oneOf } })).toEqual({
    input: {
      properties: {
        wishId: { description: 'Желание' },
        courseId: { description: 'Курс' },
      },
    },
  });
  const input = { studentId: 'id' };
  expect(await propsOf({ input }, 'notificationAction')).toEqual({
    input: { properties: { studentId: { description: 'из поля «id»' } } },
  });
  // Соответствие бывает только у кнопки сообщения: у других это схема без полей.
  expect(await propsOf({ input: { const: 'x' } }, 'useCase')).toEqual({
    input: { properties: {} },
  });
});

test('страница для сети говорит об узлах то же, что ноутбучная', async () => {
  const facts = async (open: boolean) => {
    const g = new WebGraph(dataOf(await new WebPage(doc, { open }).html()));
    const people = audiences(g);
    return g.nodes.map((n) => [n.id, factsOf(g, n, people, false, 0)]);
  };
  expect(await facts(true)).toEqual(await facts(false));
});

test('для сети: чужая форма описания и родителя не проходит', async () => {
  const wrong = { secret: 'x' } as unknown as string;
  const node = {
    ...{ id: 'a', kind: 'x', label: 'A', props: {} },
    ...{ description: wrong, parent: wrong },
  };
  const kinds = [{ kind: 'x', label: 'X', description: wrong }];
  const providers = [{ name: 'p', nodeKinds: kinds, edgeKinds: [] }];
  const page = new WebPage(
    { ...doc, providers, nodes: [node], edges: [] },
    { open: true },
  );
  const data = dataOf(await page.html());
  expect(data.nodes).toEqual([
    { id: 'a', kind: 'x', label: 'A', description: '', props: {} },
  ]);
  expect(data.providers[0]?.nodeKinds[0]?.description).toBe('');
});

test('для сети из свойств идут только названные, на всю глубину', async () => {
  const props = {
    ...{ type: 'command', ownerApp: 'shop', settings: { token: 'x' } },
    // чужая форма под знакомым именем
    hint: { secret: 'x' },
    callers: ['user', { secret: 'x' }],
    policy: {
      ...{ op: 'anyOf', denyMessage: 'x' },
      rules: [{ label: 'Читатель', name: 'x' }],
    },
    statuses: { open: { label: 'Открыта', secret: 'x' } },
    transitions: { close: { from: ['open'], to: 'closed', rejects: {} } },
    recipients: { from: 'data', input: { who: 'x' } },
    next: [{ when: 'да', to: 'b', secret: 'x' }],
  };
  const node = {
    ...{ id: 'a', kind: 'x', label: 'A', description: '' },
    props: props as object,
  };
  const page = new WebPage(
    { ...doc, nodes: [node], edges: [] },
    { open: true },
  );
  expect(dataOf(await page.html()).nodes[0]?.props as unknown).toEqual({
    type: 'command',
    callers: ['user'],
    policy: { op: 'anyOf', rules: [{ label: 'Читатель' }] },
    statuses: { open: { label: 'Открыта' } },
    transitions: { close: { from: ['open'], to: 'closed' } },
    recipients: { from: 'data' },
    next: [{ when: 'да', to: 'b' }],
  });
});

test('ссылка на карту — только у страницы, которую с карты и открывают', async () => {
  const html = await new WebPage(doc, { home: '../index.html#app=a&b' }).html();
  expect(html).toContain('<a class="home" href="../index.html#app=a&amp;b">');
  expect(html).not.toContain('<!--');
});

test('признак «для сети» из самого файла графа не проходит', async () => {
  const html = await new WebPage({ ...doc, open: true }).html();
  expect(dataOf(html).open).toBeUndefined();
});
