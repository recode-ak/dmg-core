import { describe, expect, test } from 'bun:test';
import { QueryText } from '../../cli/query-text';
import { ScreenGraph } from '../../testing/example/screen/screen.graph';
import { shopWithStock } from '../external.test-kit';
import type { GraphProvider } from '../graph-provider';
import { GraphQuery } from '../query/graph-query';
import { exampleGraph } from '../query/query.fixture';
import { lineWith, page, render, rowWith, sections } from './docs.test-kit';

const files = render({ def: shopWithStock() });
const MARK = '(внешний модуль)';

describe('StateDocs: внешний модуль', () => {
  test('шапка страниц модуля и его UC; у своих пометки нет', () => {
    for (const [path, kind, id] of [
      ['shop/stock/index.md', 'Модуль (`module`)', 'shop/stock'],
      ['shop/stock/reserve.md', 'UC (`useCase`)', 'shop/stock/reserve'],
    ] as const) {
      expect(lineWith(page(files, path), 'Вид: ')).toBe(
        `Вид: ${kind} · id: \`${id}\` · внешний модуль`,
      );
    }
    expect(lineWith(page(files, 'shop/orders/place.md'), 'Вид: ')).toBe(
      'Вид: UC (`useCase`) · id: `shop/orders/place`',
    );
  });

  test('ссылки на внешнее помечены: связь, таблица модулей, «Каталоги», errors.md', () => {
    const index = page(files, 'index.md');

    expect(page(files, 'shop/orders/place.md')).toContain(
      `- → Вызывает UC: [Занять](../stock/reserve.md) ${MARK}\n`,
    );
    expect(rowWith(index, 'Модуль другого приложения.')).toStartWith(
      `| [Склад](shop/stock/index.md) ${MARK} \`stock\` |`,
    );
    expect(rowWith(index, 'errors.md')).toStartWith(
      `| [Склад](shop/stock/index.md) ${MARK} |`,
    );
    expect(lineWith(page(files, 'shop/stock/errors.md'), '# Ошибки')).toBe(
      `# Ошибки — [Склад](index.md) ${MARK}`,
    );
    expect(rowWith(index, 'Свой модуль.')).not.toContain(MARK);
  });

  test('external не повторяется ни в «Свойствах», ни в таблице', () => {
    for (const [path, text] of files) {
      expect(text, path).not.toContain('external');
    }
    expect(sections(page(files, 'shop/stock/index.md'))).not.toContain(
      '## Свойства',
    );
    expect(
      rowWith(page(files, 'index.md'), 'Модуль другого приложения.'),
    ).toEndWith('|  |');
  });

  test('ссылка из раздела поставщика помечена', () => {
    const memo: GraphProvider = {
      name: 'memo',
      version: '1.0.0',
      kinds: () => ({
        nodes: [
          { kind: 'memoRoot', label: 'Памятки', description: 'Корень.' },
          { kind: 'memo', label: 'Памятка', description: 'Памятка.' },
        ],
        edges: [],
      }),
      contribute: () => ({
        nodes: [
          {
            kind: 'memoRoot',
            id: 'memos',
            label: 'Памятки',
            description: 'Набор.',
          },
          {
            kind: 'memo',
            id: 'memos/first',
            label: 'Первая',
            description: 'О складе.',
          },
        ],
        edges: [],
      }),
      docs: () => [
        {
          kind: 'memo',
          section: (_node, { link }) => [
            `О чём: ${link('shop/stock/reserve')}`,
          ],
        },
      ],
    };

    const withMemo = render({ def: shopWithStock(), providers: [memo] });

    expect(
      lineWith(page(withMemo, 'memos/first/index.md'), 'О чём:'),
    ).toEndWith(`reserve.md) ${MARK}`);
  });
});

test('учебное приложение: слов «внешний модуль» нет ни на странице, ни в show', () => {
  const graph = exampleGraph();
  const query = new GraphQuery(graph);
  const text = new QueryText();
  const all = [
    ...render(ScreenGraph).values(),
    ...graph.nodes().map((node) => text.show(query.show(node)).join('\n')),
  ];

  expect(all.join('\n')).not.toContain('внешний модуль');
});
