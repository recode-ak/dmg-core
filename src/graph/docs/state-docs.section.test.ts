import { describe, expect, test } from 'bun:test';
import type { GraphNode } from '../graph.types';
import { SECTION_MARK } from './docs.fixture';
import {
  lineWith,
  linkTo,
  page,
  shopFiles,
  shopFilesWith,
} from './docs.test-kit';
import { DocsGenError } from './docs-gen-error';
import type { GraphDocsContext, GraphDocsKind } from './graph-docs.types';

/** Объявление-класс: раздел читает своё поле через `this`. */
class ItemDocs implements GraphDocsKind {
  readonly kind = 'item';
  private readonly mark = 'Раздел объекта';

  section(node: GraphNode, _context: GraphDocsContext): readonly string[] {
    return [`${this.mark}: ${node.id}`];
  }
}

/** Ответ `docs()` в обход типа: поставщик другой версии пакета. */
const raw = (value: unknown) => value as readonly GraphDocsKind[];

describe('StateDocs: раздел страницы от поставщика', () => {
  const bread = () => page(shopFiles(), 'shop/food/bread.md');

  test('строки раздела выведены как есть, из контекста — граф', () => {
    expect(lineWith(bread(), SECTION_MARK)).toContain(`${SECTION_MARK}: 3`);
    expect(
      lineWith(page(shopFiles(), 'shop/food/milk.md'), 'Соседи:'),
    ).toContain('Соседи: нет');
  });

  test('link(id): путь относительно страницы — на страницу и в другой корень', () => {
    const line = lineWith(bread(), 'Соседи:');
    expect(line).toMatch(linkTo('../tools/saw.md'));
    expect(line).toMatch(linkTo('../../example/todo/createTask.md'));
  });

  test('link(id) на строку: путь страницы-дома и фрагмент с id', () => {
    const line = lineWith(bread(), 'Соседи:');
    expect(line).toMatch(linkTo('../tools/index.md#sale'));
    expect(line).toMatch(linkTo('../../index.md#depot/banner'));
  });

  test('link(id) вне графа — код без ссылки', () => {
    const line = lineWith(bread(), 'Соседи:');
    expect(line).toContain('vendor/catalog/blade');
    expect(line).not.toMatch(/\]\([^)]*vendor/);
  });

  test('раздел — метод объявления: вызов с this объявления', () => {
    const files = shopFilesWith({ docs: [new ItemDocs()] });
    expect(page(files, 'shop/food/bread.md')).toContain(
      'Раздел объекта: shop/food/bread',
    );
  });

  test('вид другого поставщика и домена раздела не получает', () => {
    const files = shopFiles();
    expect(page(files, 'annex/inbox/memo1.md')).not.toContain(SECTION_MARK);
    expect(page(files, 'example/todo/createTask.md')).not.toContain(
      SECTION_MARK,
    );
    expect(page(files, 'shop/food/index.md')).not.toContain(SECTION_MARK);
  });
});

describe('StateDocs: owns — свойства, которые раздел вывел сам', () => {
  const combo = (docs: readonly GraphDocsKind[]) =>
    page(shopFilesWith({ docs }), 'shop/food/combo.md');
  const order = (owns: readonly string[]): GraphDocsKind => ({
    kind: 'order',
    owns,
    section: () => ['Раздел заказа'],
  });

  test('owned-ключ не попадает в «Свойства», остальные на месте, раздел поставщика выведен', () => {
    const text = combo([order(['rules'])]);
    expect(text).toContain('Раздел заказа');
    expect(text).not.toContain('`rules`');
    expect(text).not.toContain('"zeta"');
    expect(text).toMatch(/^- `title`: Завтрак на двоих$/m);
    expect(text).toContain('### `fields`');
  });

  test('таблица страниц хозяина owned-ключ не пропускает', () => {
    const files = shopFilesWith({ docs: [order(['title'])] });
    expect(lineWith(page(files, 'shop/food/index.md'), '(combo.md)')).toContain(
      'title: Завтрак на двоих',
    );
  });

  test('у строки owned-ключ пропущен, прочие свойства на месте', () => {
    const rowOf = (owns?: readonly string[]) =>
      lineWith(
        page(
          shopFilesWith({
            docs: [{ kind: 'order', layout: 'row', ...(owns ? { owns } : {}) }],
          }),
          'shop/food/index.md',
        ),
        '`shop/food/combo`',
      );
    expect(rowOf()).toContain('title: Завтрак на двоих');
    expect(rowOf()).toContain('fields: {');
    const owned = rowOf(['title']);
    expect(owned).not.toContain('title: Завтрак на двоих');
    expect(owned).toContain('fields: {');
  });

  test('у корня `owns` не действует', () => {
    const files = shopFilesWith({
      docs: [{ kind: 'tag', layout: 'row', owns: ['note'] }],
      extraNodes: [
        {
          kind: 'tag',
          id: 'solo',
          label: 'Одна',
          description: 'Корень со свойством.',
          props: { note: 'на месте' },
        },
      ],
    });
    expect(page(files, 'index.md')).toContain('- `note`: на месте');
  });

  test('без owns то же свойство выводится (регресс)', () => {
    const text = combo([{ kind: 'order', section: () => ['Раздел заказа'] }]);
    expect(text).toContain('### `rules`');
  });
});

describe('StateDocs: вид без объявления — общий рендер', () => {
  test('вид поставщика с портом, но не объявленный: страница с шапкой, свойствами и связями', () => {
    const food = page(shopFiles(), 'shop/food/index.md');
    expect(food).toContain('Отдел продуктов питания.');
    expect(lineWith(food, 'Вид:')).toContain('id: `shop/food`');
    expect(food).toContain('Использует');
  });

  test('вид поставщика без порта docs — тоже страница', () => {
    const memo = page(shopFiles(), 'annex/inbox/memo1.md');
    expect(memo).toContain('Памятка продавцу.');
    expect(lineWith(memo, 'Вид:')).toContain('id: `annex/inbox/memo1`');
    expect(memo).toContain('Ссылается');
  });
});

describe('StateDocs: проверка объявлений docs()', () => {
  test('вид не из kinds() этого поставщика — DocsGenError с видом', () => {
    const run = () => shopFilesWith({ docs: [{ kind: 'useCase' }] });
    expect(run).toThrow(DocsGenError);
    expect(run).toThrow(/useCase/);
  });

  test('вид не из kinds() с объявленным code — та же ошибка с видом', () => {
    const run = () =>
      shopFilesWith({ docs: [{ kind: 'useCase', code: () => [] }] });
    expect(run).toThrow(DocsGenError);
    expect(run).toThrow(/useCase/);
  });

  test.each([
    ['страничного вида', { kind: 'item', code: () => [] }],
    ['строчного вида', { kind: 'tag', layout: 'row', code: () => [] }],
  ] satisfies [string, GraphDocsKind][])(
    'code у %s разрешён',
    (_name, declaration) => {
      expect(() => shopFilesWith({ docs: [declaration] })).not.toThrow();
    },
  );

  test('повтор объявления вида — DocsGenError с видом', () => {
    const run = () =>
      shopFilesWith({ docs: [{ kind: 'item' }, { kind: 'item' }] });
    expect(run).toThrow(DocsGenError);
    expect(run).toThrow(/item/);
  });

  test.each([
    [
      'layout не page и не row',
      raw([{ kind: 'item', layout: 'column' }]),
      /column/,
    ],
    [
      'section не функция',
      raw([{ kind: 'item', section: 'текст' }]),
      /section/,
    ],
    [
      'section у строчного вида',
      raw([{ kind: 'tag', layout: 'row', section: () => [] }]),
      /tag/,
    ],
    ['code не функция', raw([{ kind: 'item', code: 'путь' }]), /code/],
    [
      'owns без section',
      raw([{ kind: 'order', owns: ['rules'] }]),
      /owns.*order|order.*owns/s,
    ],
    [
      'owns не массив',
      raw([{ kind: 'order', section: () => [], owns: 'rules' }]),
      /owns.*order|order.*owns/s,
    ],
    [
      'owns — не массив строк',
      raw([{ kind: 'order', section: () => [], owns: [1] }]),
      /owns.*order|order.*owns/s,
    ],
    ['docs() вернул не массив', raw({ kind: 'item' }), /массив/],
    ['элемент docs() — null', raw([null]), /объявлени/],
  ])('%s — DocsGenError, а не TypeError', (_name, docs, fragment) => {
    const run = () => shopFilesWith({ docs });
    expect(run).toThrow(DocsGenError);
    expect(run).toThrow(fragment);
  });
});
