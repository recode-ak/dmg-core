import { describe, expect, test } from 'bun:test';
import {
  anchor,
  at,
  cellsOf,
  lineWith,
  page,
  rowWith,
  shopFiles,
  shopFilesWith,
} from './docs.test-kit';

describe('StateDocs: свойства узла', () => {
  const combo = () => page(shopFiles(), 'shop/food/combo.md');

  test('скаляры и массивы скаляров — строки списка', () => {
    const text = combo();
    expect(lineWith(text, 'Завтрак на двоих')).toMatch(/^- .*\btitle\b/);
    expect(text).toMatch(/^- .*\bcount\b.*\b2\b/m);
    expect(text).toMatch(/^- .*\bactive\b.*\btrue\b/m);
    expect(text).toMatch(/^- .*\blabels\b.*утро.*будни/m);
  });

  test('объект JSON Schema — таблица: имя, тип, обязательность, описание', () => {
    const code = cellsOf(rowWith(combo(), 'code'));
    expect(code).toHaveLength(4);
    expect(code[0]).toContain('code');
    expect(code[1]).toContain('string');
    expect(code[3]).toContain('Код');
  });

  test('обязательное и необязательное поле различаются', () => {
    const text = page(shopFiles(), 'example/todo/task.md');
    const required = cellsOf(rowWith(text, 'ownerId'))[2];
    const optional = cellsOf(rowWith(text, 'completedAt'))[2];
    expect(required).not.toBe(optional);
  });

  test('схема UC: тип и описание поля из JSON Schema', () => {
    const title = cellsOf(
      rowWith(page(shopFiles(), 'example/todo/createTask.md'), 'title'),
    );
    expect(title[0]).toContain('title');
    expect(title[1]).toContain('string');
    expect(title[3]).toContain('Название задачи');
  });

  test('вложенные поля — путями, массив объектов — через []', () => {
    const state = page(shopFiles(), 'example/todo/task.md');
    expect(cellsOf(rowWith(state, 'assignment.assigneeId'))[0]).toContain(
      'assignment.assigneeId',
    );
    expect(cellsOf(rowWith(combo(), 'lines[].sku'))[0]).toContain(
      'lines[].sku',
    );
  });

  test('глубина разворота ограничена: близкие уровни есть, шестой — нет', () => {
    const text = combo();
    expect(cellsOf(rowWith(text, 'deep.l2'))[0]).toContain('deep.l2');
    expect(text).not.toContain('deep.l2.l3.l4.l5.l6');
  });

  test('прочий объект — блок JSON, ключи в порядке графа', () => {
    const text = combo();
    expect(text).toContain('```json');
    expect(at(text, '"zeta"')).toBeLessThan(at(text, '"alpha"'));
    expect(page(shopFiles(), 'example/todo/task.md')).toContain(
      '"TASK_ALREADY_DONE"',
    );
  });

  test('политика UC — блок JSON с ключами в порядке графа', () => {
    const text = page(shopFiles(), 'example/todo/assignTask.md');
    expect(at(text, '"dmg"')).toBeLessThan(at(text, '"op"'));
    expect(at(text, '"op"')).toBeLessThan(at(text, '"canManage"'));
  });

  test('объект-схема не дублируется блоком JSON', () => {
    expect(combo()).not.toContain('"properties"');
  });

  test('символ | и перевод строки в ячейке не ломают таблицу', () => {
    const files = shopFiles();
    const sale = rowWith(
      page(files, 'shop/tools/index.md'),
      anchor('shop/tools/sale'),
    );
    expect(sale).toContain('Метка \\| с чертой');
    expect(sale).toContain('и переводом строки.');
    const field = rowWith(combo(), 'code');
    expect(cellsOf(field)[3]).toContain('Код \\| заказа');
    expect(cellsOf(field)).toHaveLength(4);
  });
});

describe('StateDocs: перевод строки в скаляре', () => {
  test('строка списка свойств не рвётся: перевод строки — <br>', () => {
    const files = shopFilesWith({
      extraNodes: [
        {
          kind: 'order',
          id: 'shop/food/note',
          label: 'Заказ с примечанием',
          description: 'Заказ.',
          props: { note: 'первая\nвторая' },
        },
      ],
    });
    expect(page(files, 'shop/food/note.md')).toMatch(
      /^- `note`: первая<br>вторая$/m,
    );
  });
});

describe('StateDocs: свойства в строчной раскладке', () => {
  const row = () =>
    rowWith(
      page(shopFiles(), 'shop/food/bread.md'),
      anchor('shop/food/bread/organic'),
    );

  test('скаляр и схема — одной строкой «поле: тип», прочие объекты опущены', () => {
    expect(row()).toContain('weight');
    expect(row()).toContain('origin: string');
    expect(row()).not.toContain('meta');
    expect(row()).not.toContain('"x"');
  });
});
