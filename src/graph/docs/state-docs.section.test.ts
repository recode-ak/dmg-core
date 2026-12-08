import { describe, expect, test } from 'bun:test';
import type { GraphNode } from '../graph.types';
import { SECTION_MARK } from './docs.fixture';
import {
  anchor,
  at,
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

  test('раздел стоит после шапки и перед свойствами и связями', () => {
    const text = bread();
    const header = at(text, 'Хлеб на каждый день.');
    const section = at(text, SECTION_MARK);
    const props = at(text, /^- .*\bprice\b/m);
    const edges = at(text, 'Использует');
    expect(header).toBeLessThan(section);
    expect(section).toBeLessThan(props);
    expect(section).toBeLessThan(edges);
  });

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
    expect(line).toMatch(linkTo('../tools/index.md#shop/tools/sale'));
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

describe('StateDocs: вид без объявления — общий рендер', () => {
  test('вид поставщика с портом, но не объявленный: страница с шапкой, свойствами и связями', () => {
    const food = page(shopFiles(), 'shop/food/index.md');
    expect(food).toContain('Отдел продуктов питания.');
    expect(food).toContain(anchor('shop/food'));
    expect(food).toContain('Использует');
  });

  test('вид поставщика без порта docs — тоже страница', () => {
    const memo = page(shopFiles(), 'annex/inbox/memo1.md');
    expect(memo).toContain('Памятка продавцу.');
    expect(memo).toContain(anchor('annex/inbox/memo1'));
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
    ['docs() вернул не массив', raw({ kind: 'item' }), /массив/],
    ['элемент docs() — null', raw([null]), /объявлени/],
  ])('%s — DocsGenError, а не TypeError', (_name, docs, fragment) => {
    const run = () => shopFilesWith({ docs });
    expect(run).toThrow(DocsGenError);
    expect(run).toThrow(fragment);
  });
});
