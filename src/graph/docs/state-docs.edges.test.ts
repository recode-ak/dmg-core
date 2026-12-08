import { describe, expect, test } from 'bun:test';
import {
  blockOf,
  cellsOf,
  lineWith,
  linkTo,
  page,
  rowWith,
  shopFiles,
  TreeLinks,
} from './docs.test-kit';

describe('StateDocs: рёбра на странице узла', () => {
  test('label вида ребра берётся у поставщика ребра, а не из кода ядра', () => {
    const bread = page(shopFiles(), 'shop/food/bread.md');
    expect(bread).toContain('Ссылается');
    expect(bread).toMatch(linkTo('../../annex/inbox/memo1.md'));
  });
});

describe('StateDocs: ссылки между корнями и связи строки', () => {
  test('страница модуля домена ссылается в страницу другого корня через ..', () => {
    const module = page(shopFiles(), 'example/todo/index.md');
    expect(module).toMatch(linkTo('../../shop/food/index.md'));
    expect(page(shopFiles(), 'shop/food/index.md')).toMatch(
      linkTo('../../example/todo/index.md'),
    );
  });
});

/** Связи — одна строка на вид и направление, без подзаголовков; текст ссылки — подпись узла. */
describe('StateDocs: связи строкой со стрелками', () => {
  const tools = () => page(shopFiles(), 'shop/tools/index.md');

  test('подзаголовков «Исходящие», «Входящие» и заголовков уровня #### нет', () => {
    for (const path of ['shop/tools/index.md', 'example/todo/createTask.md']) {
      const text = page(shopFiles(), path);
      expect(text, path).not.toMatch(/^#### /m);
      expect(text, path).not.toContain('Исходящие');
      expect(text, path).not.toContain('Входящие');
    }
  });

  test('одна строка на вид и направление: «→ Вид: …», «← Вид: …», концы через «, »; исходящие раньше входящих, вид по кодовым единицам, концы по id', () => {
    expect(blockOf(tools(), '## Связи')).toBe(
      [
        '- → Поставляет: [Запасы](../../depot/stock/index.md) (days: 3)',
        '- → Использует: [Продукты](../food/index.md), `vendor/catalog`',
        '- ← Использует: [Продукты](../food/index.md), [Хлеб](../food/bread.md)',
      ].join('\n'),
    );
  });

  test('текст ссылки — подпись узла, id в него не входит', () => {
    for (const [path, text] of shopFiles()) {
      expect(text, path).not.toMatch(/\[[^\]\n]*`[^\]\n]*\]\(/);
    }
  });

  test('узел вне графа — код в той же строке, ссылки нет', () => {
    const line = lineWith(
      page(shopFiles(), 'shop/food/bread.md'),
      '- → Использует:',
    );
    expect(line).toContain('`vendor/catalog/blade`');
    expect(line).toContain('[Молоко](milk.md)');
    expect(line).not.toMatch(/\]\([^)]*vendor/);
  });

  test('ячейка строки таблицы — те же тексты, через <br>', () => {
    const row = rowWith(
      tools(),
      TreeLinks.rowAnchor('shop/tools', 'shop/tools/sale'),
    );
    expect(cellsOf(row)[3]).toBe(
      '→ Использует: [Пила](saw.md)<br>← Использует: [Хлеб](../food/bread.md)',
    );
  });
});
