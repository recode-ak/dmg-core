import { describe, expect, test } from 'bun:test';
import { QueryText } from '../../cli/query-text';
import { AppGraph } from '../domain/app-graph';
import { shopWithTwoStockOperations } from '../external.test-kit';
import { GraphQuery } from './graph-query';
import { nodeOf } from './query.fixture';

const run = (external = true) => {
  const graph = new AppGraph({
    def: shopWithTwoStockOperations(external),
  }).build();
  const query = new GraphQuery(graph);
  return {
    impact: (id: string) => query.impact(nodeOf(graph, id)),
    whoCalls: (id: string) => query.whoCalls(nodeOf(graph, id)),
  };
};

const called = (result: ReturnType<ReturnType<typeof run>['whoCalls']>) =>
  result.groups.flatMap((group) =>
    group.callers.map((caller) => [caller.id, caller.calls]),
  );

describe('GraphQuery: внешний модуль целиком', () => {
  test('impact: зовущие любую его операцию; изнутри и лишь dependsOn — нет', () => {
    const { dependents, totals } = run().impact('shop/stock');

    expect(
      dependents.map((row) => [row.node.id, row.depth, row.through]),
    ).toEqual([
      ['shop/orders/cancel', 1, 'shop/stock/release'],
      ['shop/orders/place', 1, 'shop/stock/reserve'],
      ['shop/orders/recount', 1, 'shop/stock/release'],
    ]);
    expect(totals.map((total) => [total.kind, total.dependents])).toEqual([
      ['useCase', 3],
    ]);
    expect(new QueryText().impact(run().impact('shop/stock'))).toContain(
      '  shop/orders/place — UC «place» · calls · через shop/stock/reserve',
    );
  });

  test('who-calls: вызывающий один раз, названы его операции', () => {
    const result = run().whoCalls('shop/stock');

    expect(result.total).toBe(3);
    expect(called(result)).toEqual([
      ['shop/orders/cancel', ['shop/stock/release']],
      ['shop/orders/place', ['shop/stock/reserve']],
      ['shop/orders/recount', ['shop/stock/release', 'shop/stock/reserve']],
    ]);
    expect(new QueryText().whoCalls(result)).toContain(
      '  shop/orders/recount — UC «recount» · зовёт shop/stock/release, shop/stock/reserve',
    );
  });

  test('операция внешнего модуля — только она', () => {
    const result = run().whoCalls('shop/stock/reserve');

    expect(called(result)).toEqual([
      ['shop/orders/place', undefined],
      ['shop/orders/recount', undefined],
    ]);
    expect(
      run()
        .impact('shop/stock/reserve')
        .dependents.map((row) => [row.node.id, row.through]),
    ).toEqual([
      ['shop/orders/place', 'shop/stock/reserve'],
      ['shop/orders/recount', 'shop/stock/reserve'],
    ]);
  });

  test('свой модуль целиком не раскрывается', () => {
    const own = run(false);

    expect(own.impact('shop/stock').dependents).toEqual([]);
    expect(own.whoCalls('shop/stock').total).toBe(0);
    expect(run().impact('shop/orders').dependents).toEqual([]);
    expect(run().whoCalls('shop/orders').total).toBe(0);
  });
});
