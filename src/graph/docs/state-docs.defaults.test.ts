import { describe, expect, test } from 'bun:test';
import { cellsOf, orderPage, page, rowWith, shopFiles } from './docs.test-kit';

/** `false`, пустой массив и пустой объект — значения по умолчанию, не пишутся; `0`, `''`, `null` — пишутся. */
describe('StateDocs: свойства по умолчанию не пишутся', () => {
  test('на странице: false, [] и {} опущены; 0, пустая строка, null и true — на месте', () => {
    const text = orderPage({
      flag: false,
      tags: [],
      meta: {},
      n: 0,
      s: '',
      nothing: null,
      active: true,
    });
    expect(text).toMatch(/^- `n`: 0$/m);
    expect(text).toMatch(/^- `s`: ?$/m);
    expect(text).toMatch(/^- `nothing`: null$/m);
    expect(text).toMatch(/^- `active`: true$/m);
    for (const omitted of ['flag', 'tags', 'meta']) {
      expect(text, omitted).not.toContain(`\`${omitted}\``);
    }
    expect(text).not.toContain('```json');
  });

  test('все свойства по умолчанию — раздела «Свойства» нет', () => {
    const text = orderPage({ flag: false, tags: [], meta: {} });
    expect(text).not.toMatch(/^## Свойства$/m);
  });

  test('строка таблицы страниц модуля: у UC нет exposed и personal, есть type и callers', () => {
    const row = rowWith(
      page(shopFiles(), 'example/todo/index.md'),
      '(createTask.md)',
    );
    expect(cellsOf(row)[2]).toBe('type: command; callers: user');
  });
});
