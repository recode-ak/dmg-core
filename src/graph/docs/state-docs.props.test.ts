import { describe, expect, test } from 'bun:test';
import {
  at,
  blockOf,
  cellsOf,
  lineWith,
  orderPage,
  page,
  rowWith,
  shopFiles,
  shopFilesWith,
  TreeLinks,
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

  test('вложенное не раскрывается: объект и массив объектов — одна строка с отметкой «поля — в Def»', () => {
    const state = page(shopFiles(), 'example/todo/task.md');
    const assignment = cellsOf(rowWith(state, '`assignment`'));
    expect(assignment[1]).toMatch(
      /^object \(поля — в Def, отпечаток [0-9a-f]{4}\)$/,
    );
    expect(assignment[3]).toContain('Назначение задачи');
    expect(state).not.toContain('assignment.assigneeId');
    const lines = cellsOf(rowWith(combo(), '`lines`'));
    expect(lines[1]).toMatch(
      /^object\[\] \(поля — в Def, отпечаток [0-9a-f]{4}\)$/,
    );
    expect(combo()).not.toContain('lines[].sku');
  });

  test('прочий объект — блок JSON, ключи в порядке графа', () => {
    const text = combo();
    expect(text).toContain('```json');
    expect(at(text, '"zeta"')).toBeLessThan(at(text, '"alpha"'));
    expect(page(shopFiles(), 'example/todo/task.md')).toContain(
      '"TASK_ALREADY_DONE"',
    );
  });

  test('объект-схема не дублируется блоком JSON', () => {
    expect(combo()).not.toContain('"properties"');
  });

  test('символ | и перевод строки в ячейке не ломают таблицу', () => {
    const files = shopFiles();
    const sale = rowWith(
      page(files, 'shop/tools/index.md'),
      TreeLinks.rowAnchor('shop/tools', 'shop/tools/sale'),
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
      TreeLinks.rowAnchor('shop/food/bread', 'shop/food/bread/organic'),
    );

  test('скаляр и схема — одной строкой «поле: тип», прочие объекты опущены', () => {
    expect(row()).toContain('weight');
    expect(row()).toContain('origin: string');
    expect(row()).not.toContain('meta');
    expect(row()).not.toContain('"x"');
  });
});

describe('StateDocs: схема под заголовком свойства', () => {
  const task = {
    type: 'object',
    required: ['id'],
    properties: { id: { type: 'string', description: 'Идентификатор' } },
  };
  const user = {
    type: 'object',
    properties: { login: { type: 'string', description: 'Логин' } },
  };

  test('распознанный корень — вывод SchemaText под `### key`, без блока JSON', () => {
    const block = blockOf(
      orderPage({ either: { oneOf: [task, user] } }),
      '### `either`',
    );
    expect(block.split('\n')[0]).toBe('Вариант 1:');
    expect(block).toContain('| `login` | string | нет | Логин |');
    expect(block).not.toContain('```json');
  });

  test('нераспознанный объект — блок json из одной строки, ключи в порядке графа', () => {
    const value = { b: 1, a: { x: [1, 2], note: 'текст' } };
    const block = blockOf(orderPage({ meta: value }), '### `meta`');
    expect(block).toBe('```json\n{"b":1,"a":{"x":[1,2],"note":"текст"}}\n```');
  });

  test('нераспознанное — блок JSON, $schema не вырезается, исключения нет', () => {
    const text = orderPage({
      plain: {
        $schema: 'http://json-schema.org/draft-07/schema#',
        type: 'string',
      },
      mixed: { oneOf: [task, { type: 'string' }] },
    });
    const plain = blockOf(text, '### `plain`');
    expect(plain).toContain('```json');
    expect(plain).toContain('"$schema"');
    const mixed = blockOf(text, '### `mixed`');
    expect(mixed).toContain('```json');
    expect(mixed).not.toContain('Вариант 1:');
  });
});
