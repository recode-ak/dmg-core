// Фикстура генератора состояния: нейтральный поставщик «магазин» с разделом
// страницы и строчным видом, второй поставщик без порта `docs`, приложение из
// них поверх учебного домена. Ядро о предметной области не знает.
import * as v from 'valibot';
import { ExampleAppDef } from '../../testing/example/platform/domain/example.app';
import type { GraphApp } from '../domain/graph-app.types';
import type { GraphEdgeInput, GraphNodeInput } from '../graph.types';
import type { GraphContribution, GraphProvider } from '../graph-provider';
import type { GraphKinds } from '../kind-registry.types';
import type { GraphDocsKind } from './graph-docs.types';

/** Первая строка раздела страницы вида `item`; по ней тесты находят раздел. */
export const SECTION_MARK = 'Цена товара';

/** Свойства узла вида `order`: схема, прочий объект, скаляры, глубокая схема. */
export const ORDER_PROPS = {
  title: 'Завтрак на двоих',
  count: 2,
  active: true,
  labels: ['утро', 'будни'],
  fields: {
    type: 'object',
    required: ['code'],
    properties: {
      code: { type: 'string', description: 'Код | заказа' },
      lines: {
        type: 'array',
        items: {
          type: 'object',
          properties: { sku: { type: 'string', description: 'Артикул' } },
        },
      },
      deep: {
        type: 'object',
        properties: {
          l2: {
            type: 'object',
            properties: {
              l3: {
                type: 'object',
                properties: {
                  l4: {
                    type: 'object',
                    properties: {
                      l5: {
                        type: 'object',
                        properties: { l6: { type: 'string' } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  rules: { zeta: 1, alpha: { dmg: 'rule', op: 'allowAll' } },
} as const;

const free = v.record(v.string(), v.unknown());

const SHOP_KINDS: GraphKinds = {
  nodes: [
    { kind: 'shop', label: 'Магазин', description: 'Корень набора.' },
    { kind: 'dept', label: 'Отдел', description: 'Группа товаров.' },
    {
      kind: 'item',
      label: 'Товар',
      description: 'Позиция с ценой.',
      props: v.strictObject({ price: v.number() }),
    },
    {
      kind: 'tag',
      label: 'Метка',
      description: 'Короткая пометка к товару или отделу.',
      props: free,
    },
    {
      kind: 'order',
      label: 'Заказ',
      description: 'Заказ с произвольными свойствами.',
      props: free,
    },
  ],
  edges: [
    { kind: 'uses', label: 'Использует', description: 'Связь без свойств.' },
    {
      kind: 'ships',
      label: 'Поставляет',
      description: 'Связь со сроком.',
      props: v.strictObject({ days: v.number() }),
    },
  ],
};

const ANNEX_KINDS: GraphKinds = {
  nodes: [
    { kind: 'annexRoot', label: 'Дополнение', description: 'Корень набора.' },
    { kind: 'folder', label: 'Папка', description: 'Папка заметок.' },
    { kind: 'memo', label: 'Памятка', description: 'Заметка продавцу.' },
  ],
  edges: [{ kind: 'refs', label: 'Ссылается', description: 'Ссылка памятки.' }],
};

const node = (
  kind: string,
  id: string,
  label: string,
  description: string,
  props?: Record<string, unknown>,
): GraphNodeInput => ({
  kind,
  id,
  label,
  description,
  ...(props ? { props } : {}),
});

const edge = (
  kind: string,
  from: string,
  to: string,
  props?: Record<string, unknown>,
): GraphEdgeInput => ({ kind, from, to, ...(props ? { props } : {}) });

const SHOP_NODES: readonly GraphNodeInput[] = [
  node('shop', 'shop', 'Магазин', 'Торговая сеть города.'),
  node('dept', 'shop/food', 'Продукты', 'Отдел продуктов питания.'),
  node('item', 'shop/food/bread', 'Хлеб', 'Хлеб на каждый день.', {
    price: 3,
  }),
  node('tag', 'shop/food/bread/organic', 'Органик', 'Без добавок.', {
    weight: 1,
    schema: { type: 'object', properties: { origin: { type: 'string' } } },
    meta: { x: 1 },
  }),
  node('item', 'shop/food/milk', 'Молоко', 'Молоко пастеризованное.', {
    price: 5,
  }),
  node('tag', 'shop/food/fresh', 'Свежее', 'Привезли сегодня.', { weight: 2 }),
  node('item', 'shop/food/bare', 'Без описания', '', { price: 1 }),
  node(
    'order',
    'shop/food/combo',
    'Завтрак',
    'Хлеб с молоком в одном заказе.',
    ORDER_PROPS,
  ),
  node('dept', 'shop/tools', 'Инструменты', 'Отдел инструментов.'),
  node('item', 'shop/tools/saw', 'Пила', 'Ручная пила.', { price: 40 }),
  node(
    'tag',
    'shop/tools/sale',
    'Скидка',
    'Метка | с чертой\nи переводом строки.',
    { weight: 5 },
  ),
  node('tag', 'shop/tools/blank', 'Пустая метка', '', { weight: 0 }),
  node('shop', 'depot', 'Склад', 'Склад магазина.'),
  node('tag', 'depot/banner', 'Баннер', 'Растяжка на входе.', { weight: 9 }),
  node('dept', 'depot/stock', 'Запасы', 'Паллеты на хранении.'),
  node('item', 'depot/stock/pallet', 'Паллета', 'Паллета с запасом.', {
    price: 100,
  }),
];

const SHOP_EDGES: readonly GraphEdgeInput[] = [
  edge('uses', 'shop/tools', 'shop/food'),
  edge('uses', 'shop/tools', 'vendor/catalog'),
  edge('ships', 'shop/tools', 'depot/stock', { days: 3 }),
  edge('uses', 'shop/food', 'shop/tools'),
  edge('uses', 'shop/food/bread', 'shop/tools'),
  edge('uses', 'shop/food', 'example/todo'),
  edge('uses', 'shop/food/bread', 'shop/food/milk'),
  edge('uses', 'shop/food/bread', 'shop/tools/saw'),
  edge('uses', 'shop/food/bread', 'shop/tools/sale'),
  edge('uses', 'shop/food/bread', 'depot/banner'),
  edge('uses', 'shop/food/bread', 'example/todo/createTask'),
  edge('uses', 'shop/food/bread', 'vendor/catalog/blade'),
  edge('ships', 'shop/tools/saw', 'depot/stock/pallet', { days: 2 }),
  edge('uses', 'shop/tools/sale', 'shop/tools/saw'),
];

const ANNEX_NODES: readonly GraphNodeInput[] = [
  node('annexRoot', 'annex', 'Дополнение', 'Дополнение к магазину.'),
  node('folder', 'annex/inbox', 'Входящие', 'Папка входящих.'),
  node('memo', 'annex/inbox/memo1', 'Памятка', 'Памятка продавцу.'),
];

const ANNEX_EDGES: readonly GraphEdgeInput[] = [
  edge('refs', 'annex/inbox/memo1', 'shop/food/bread'),
];

/**
 * Объявления по умолчанию: `tag` — строка, `item` — страница с разделом;
 * `dept`, `order`, `shop` не объявлены. Порядок — не по алфавиту видов.
 */
export const shopDocs = (): readonly GraphDocsKind[] => [
  { kind: 'tag', layout: 'row' },
  {
    kind: 'item',
    section: (item, { graph, link }) => {
      const near = graph.outgoing(item.id, 'uses').map((e) => link(e.to));
      return [
        `${SECTION_MARK}: ${item.props.price}`,
        `Соседи: ${near.length > 0 ? near.join(', ') : 'нет'}`,
      ];
    },
  },
];

export type ShopOptions = {
  /** Объявления `docs()` поставщика «магазин»; по умолчанию `shopDocs()`. */
  readonly docs?: readonly GraphDocsKind[];
  /** Узлы сверх набора — для коллизий путей. */
  readonly extraNodes?: readonly GraphNodeInput[];
  /** Рёбра сверх набора — для ссылок между корнями. */
  readonly extraEdges?: readonly GraphEdgeInput[];
  /** Обратный порядок вклада и поставщиков: на результат влиять не должен. */
  readonly reversed?: boolean;
};

const ordered = <T>(items: readonly T[], reversed: boolean): T[] =>
  reversed ? [...items].reverse() : [...items];

/** Поставщик «магазин»: корни `shop` и `depot`, порт `docs()` объявлен. */
export class ShopProvider implements GraphProvider {
  readonly name = 'shop';
  readonly version = '7.3.9';

  constructor(private readonly options: ShopOptions = {}) {}

  kinds(): GraphKinds {
    return SHOP_KINDS;
  }

  contribute(): GraphContribution {
    const reversed = this.options.reversed ?? false;
    return {
      nodes: ordered(
        [...SHOP_NODES, ...(this.options.extraNodes ?? [])],
        reversed,
      ),
      edges: ordered(
        [...SHOP_EDGES, ...(this.options.extraEdges ?? [])],
        reversed,
      ),
    };
  }

  docs(): readonly GraphDocsKind[] {
    return this.options.docs ?? shopDocs();
  }
}

/** Поставщик без порта `docs`: его виды рисует общий рендер. */
export class AnnexProvider implements GraphProvider {
  readonly name = 'annex';
  readonly version = '2.0.1';

  constructor(private readonly reversed = false) {}

  kinds(): GraphKinds {
    return ANNEX_KINDS;
  }

  contribute(): GraphContribution {
    return {
      nodes: ordered(ANNEX_NODES, this.reversed),
      edges: ordered(ANNEX_EDGES, this.reversed),
    };
  }
}

/** Учебный домен плюс «магазин» и «дополнение»: три корня сверх домена. */
export function shopApp(options: ShopOptions = {}): GraphApp {
  const reversed = options.reversed ?? false;
  return {
    def: ExampleAppDef,
    providers: ordered(
      [new ShopProvider(options), new AnnexProvider(reversed)],
      reversed,
    ),
  };
}
