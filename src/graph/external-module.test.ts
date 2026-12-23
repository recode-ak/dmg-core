import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { AppGraph } from './domain/app-graph';
import { shopWithStock } from './external.test-kit';
import { ExternalModule } from './external-module';
import type { Graph } from './graph';
import { GraphBuilder } from './graph-builder';
import type { GraphProvider } from './graph-provider';
import { nodeOf, queryGraph } from './query/query.fixture';

const shop = (external = true): Graph =>
  new AppGraph({ def: shopWithStock(external) }).build();

const holds = (graph: Graph, id: string): boolean =>
  ExternalModule.holds(graph, nodeOf(graph, id));

describe('ExternalModule', () => {
  test('внешний модуль, его UC и ошибка агрегата — внешние', () => {
    const graph = shop();

    for (const id of [
      'shop/stock',
      'shop/stock/reserve',
      'shop/stock/item/ITEM_OUT_OF_STOCK',
    ]) {
      expect(holds(graph, id), id).toBe(true);
    }
  });

  test('свой модуль, его UC, приложение и external: false — нет', () => {
    const graph = shop();

    for (const id of ['shop', 'shop/orders', 'shop/orders/place']) {
      expect(holds(graph, id), id).toBe(false);
    }
    expect(holds(shop(false), 'shop/stock/reserve')).toBe(false);
  });

  test('external у вида другого поставщика ничего не значит', () => {
    const other: GraphProvider = {
      name: 'other',
      version: '1.0.0',
      kinds: () => ({
        nodes: [
          {
            kind: 'module-like',
            label: 'Блок',
            description: 'Не модуль домена.',
            props: v.object({ external: v.boolean() }),
          },
        ],
        edges: [],
      }),
      contribute: () => ({
        nodes: [
          {
            kind: 'module-like',
            id: 'block',
            label: 'Блок',
            description: 'Блок.',
            props: { external: true },
          },
        ],
        edges: [],
      }),
    };
    const graph = new GraphBuilder().add(other).build();

    expect(holds(graph, 'block')).toBe(false);
    expect(ExternalModule.said(nodeOf(graph, 'block'))).toEqual([]);
  });

  test('приложение под другим корнем — внешний остался внешним', () => {
    const host = queryGraph();
    const under = host.roots()[0]?.id ?? '';

    const graph = host.mount(shop(), under);

    expect(holds(graph, `${under}/shop/stock/reserve`)).toBe(true);
    expect(holds(graph, `${under}/shop/orders/place`)).toBe(false);
  });

  test('said: external — только у самого внешнего модуля', () => {
    const graph = shop();
    const said = (id: string) => ExternalModule.said(nodeOf(graph, id));

    expect(said('shop/stock')).toEqual(['external']);
    expect(said('shop/stock/reserve')).toEqual([]);
    expect(said('shop/orders')).toEqual([]);
  });
});
