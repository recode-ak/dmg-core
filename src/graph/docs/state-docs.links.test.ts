import { describe, expect, test } from 'bun:test';
import { AppGraph } from '../domain/app-graph';
import type { GraphEdgeInput } from '../graph.types';
import { shopApp } from './docs.fixture';
import {
  cellsOf,
  type Files,
  linkTo,
  page,
  rowWith,
  shopFiles,
  shopFilesWith,
  TreeLinks,
} from './docs.test-kit';

const TODO = 'example/todo';

const TO_EVENT: GraphEdgeInput = {
  kind: 'uses',
  from: 'shop/food/bread',
  to: `${TODO}/task/created`,
};

const BRACKETS = {
  kind: 'item',
  id: 'shop/food/brk',
  label: 'Ящик [1]',
  description: 'Товар с квадратными скобками в подписи.',
  props: { price: 1 },
};

const withExtraEdge = (): Files =>
  shopFilesWith({
    extraEdges: [
      TO_EVENT,
      { kind: 'uses', from: 'shop/food/bread', to: BRACKETS.id },
    ],
    extraNodes: [BRACKETS],
  });

/** Узлы-строки: у них нет файла, кроме корней; строка несёт полный `id` кодом. */
const ROW_KINDS = [
  'event',
  'error',
  'eventReaction',
  'job',
  'domainRule',
  'tag',
];

describe('StateDocs: целостность ссылок и якорей дерева', () => {
  test('все ссылки фикстуры разрешаются в файл и якорь; ссылки на каталоги есть', () => {
    const tree = new TreeLinks(shopFiles());
    expect(tree.broken()).toEqual([]);
    expect(tree.linksTo(`${TODO}/events.md`).length).toBeGreaterThan(0);
    expect(tree.linksTo(`${TODO}/errors.md`).length).toBeGreaterThan(0);
  });

  test('ребро из магазина в событие домена и подпись со скобками — ссылки не рвутся', () => {
    const files = withExtraEdge();
    const tree = new TreeLinks(files);
    expect(tree.broken()).toEqual([]);
    expect(page(files, 'shop/food/bread.md')).toContain(
      '[Ящик \\[1\\]](brk.md)',
    );
  });

  test('якоря в каждом файле уникальны', () => {
    expect(new TreeLinks(shopFiles()).duplicates()).toEqual([]);
    expect(new TreeLinks(withExtraEdge()).duplicates()).toEqual([]);
  });

  test('ссылка из другого корня на событие домена ведёт в каталог модуля, якорь есть', () => {
    const files = withExtraEdge();
    expect(page(files, 'shop/food/bread.md')).toMatch(
      linkTo(`../../${TODO}/events.md#task/created`),
    );
    expect(new TreeLinks(files).anchorsOf(`${TODO}/events.md`)).toContain(
      'task/created',
    );
    const row = rowWith(
      page(files, `${TODO}/events.md`),
      TreeLinks.rowAnchor(TODO, `${TODO}/task/created`),
    );
    expect(row).toContain('← Использует: [Хлеб](../../shop/food/bread.md)');
  });

  test('ссылки из UC и реакций ведут в каталог модуля коротким фрагментом', () => {
    const files = shopFiles();
    expect(page(files, `${TODO}/createTask.md`)).toMatch(
      linkTo('events.md#task/created'),
    );
    expect(page(files, `${TODO}/index.md`)).toMatch(
      linkTo('events.md#task/archived'),
    );
    expect(page(files, `${TODO}/index.md`)).toMatch(
      linkTo('../users/events.md#user/removed'),
    );
  });
});

describe('StateDocs: полный id виден в строке при коротком якоре', () => {
  test('колонка «Узел» строки: короткий якорь, подпись и полный id кодом', () => {
    const files = shopFiles();
    const cell = (path: string, host: string, id: string) =>
      cellsOf(rowWith(page(files, path), TreeLinks.rowAnchor(host, id)))[0];
    expect(
      cell(`${TODO}/index.md`, TODO, `${TODO}/releaseRemovedUserTasks`),
    ).toBe(
      `<a id="releaseRemovedUserTasks"></a>Освободить задачи удалённого пользователя \`${TODO}/releaseRemovedUserTasks\``,
    );
    expect(cell('shop/tools/index.md', 'shop/tools', 'shop/tools/sale')).toBe(
      '<a id="sale"></a>Скидка `shop/tools/sale`',
    );
    expect(cell('index.md', 'depot', 'depot/banner')).toBe(
      '<a id="depot/banner"></a>Баннер `depot/banner`',
    );
  });

  test('строка таблицы страниц (ссылка на страницу узла) — по-прежнему последний сегмент', () => {
    const row = rowWith(page(shopFiles(), 'shop/food/index.md'), '(bread.md)');
    expect(cellsOf(row)[0]).toBe('[Хлеб](bread.md) `bread`');
  });

  test('полный id каждого узла-строки графа находится в тексте дерева', () => {
    const text = [...shopFiles().values()].join('\n');
    const rows = new AppGraph(shopApp())
      .build()
      .nodes()
      .filter((node) => ROW_KINDS.includes(node.kind));
    expect(rows.length).toBeGreaterThan(20);
    for (const node of rows) {
      expect(text, node.id).toContain(`\`${node.id}\``);
    }
  });
});
