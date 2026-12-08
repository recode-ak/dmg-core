import { describe, expect, test } from 'bun:test';
import { CodePaths } from './code-paths';
import { SECTION_MARK, shopApp } from './docs.fixture';
import {
  at,
  defaultLayout,
  type Files,
  page,
  render,
  sections,
  shopFilesWith,
  TODO_CODE,
} from './docs.test-kit';

/** Порядок страницы: суть сверху — шапка, раздел поставщика, связи, состав, таблицы узлов; детали — «Свойства» в конце. */
describe('StateDocs: порядок разделов страницы', () => {
  const files: Files = render(
    shopApp(),
    CodePaths.of(defaultLayout(), [
      TODO_CODE.ucDomain,
      TODO_CODE.ucBackend,
      TODO_CODE.moduleDomain,
      TODO_CODE.moduleBackend,
    ]),
  );

  test('UC: вид, описание, «Код:», «Связи», «Свойства» — свойства последним разделом', () => {
    const text = page(files, 'example/todo/createTask.md');
    const positions = [
      at(text, 'Вид:'),
      at(text, 'Добавляет открытую задачу'),
      at(text, 'Код:'),
      at(text, /^## Связи$/m),
      at(text, /^## Свойства$/m),
    ];
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(sections(text)).toEqual(['## Связи', '## Свойства']);
  });

  test('модуль: «Код:», «Связи», «Состав», таблицы узлов; раздела «Свойства» нет — все свойства по умолчанию', () => {
    const text = page(files, 'example/todo/index.md');
    expect(at(text, 'Код:')).toBeLessThan(at(text, /^## Связи$/m));
    expect(at(text, /^## Связи$/m)).toBeLessThan(at(text, /^## Состав$/m));
    expect(at(text, /^## Состав$/m)).toBeLessThan(at(text, /^## Агрегат$/m));
    expect(sections(text).slice(0, 2)).toEqual(['## Связи', '## Состав']);
    expect(sections(text)).not.toContain('## Свойства');
  });

  test('агрегат: «Связи», «Состав», таблицы правил, затем «Свойства»', () => {
    const text = page(files, 'example/todo/task.md');
    expect(sections(text)).toEqual([
      '## Связи',
      '## Состав',
      '## Доменное правило',
      '## Свойства',
    ]);
  });

  test('страница с разделом поставщика: раздел, «Связи», «Свойства»', () => {
    const text = page(files, 'shop/food/bread.md');
    const section = at(text, SECTION_MARK);
    expect(at(text, 'Хлеб на каждый день.')).toBeLessThan(section);
    expect(section).toBeLessThan(at(text, /^## Связи$/m));
    expect(at(text, /^## Связи$/m)).toBeLessThan(at(text, /^## Свойства$/m));
    expect(at(text, /^## Свойства$/m)).toBeLessThan(
      at(text, /^- `price`: 3$/m),
    );
  });

  test('секция корня в index.md — тот же порядок на уровень глубже: «Состав», таблицы, «Свойства»', () => {
    const map = page(
      shopFilesWith({
        extraNodes: [
          {
            kind: 'order',
            id: 'lone',
            label: 'Одиночка',
            description: 'Корень со свойством.',
            props: { note: 'x' },
          },
          {
            kind: 'order',
            id: 'lone/child',
            label: 'Дитя',
            description: 'Потомок.',
            props: { n: 1 },
          },
        ],
      }),
      'index.md',
    );
    const root = map.slice(
      at(map, '<a id="lone"></a>'),
      at(map, '<a id="shop"></a>'),
    );
    const headings = root.split('\n').filter((line) => /^### /.test(line));
    expect(headings).toEqual(['### Состав', '### Заказ', '### Свойства']);
  });
});
