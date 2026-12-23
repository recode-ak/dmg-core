import { describe, expect, it } from 'bun:test';
import { AppGraph } from '../domain/app-graph';
import { shopWithStock } from '../external.test-kit';
import { GraphId } from '../graph-id';
import { GraphQuery } from './graph-query';
import { exampleGraph, nodeOf, queryGraph } from './query.fixture';

const exampleApp = exampleGraph();
const syntheticApp = queryGraph();

const example = (id: string, options?: { limit?: number }) =>
  new GraphQuery(exampleApp).show(nodeOf(exampleApp, id), options);

const synthetic = (id: string) =>
  new GraphQuery(syntheticApp).show(nodeOf(syntheticApp, id));

const endIds = (group: { ends: readonly { id: string }[] }) =>
  group.ends.map((end) => end.id);

describe('GraphQuery.show: учебное приложение', () => {
  it('цель: id, вид с подписью, подпись, описание и ссылка на хозяина', () => {
    expect(example('example/todo/createTask').node).toEqual({
      id: 'example/todo/createTask',
      kind: 'useCase',
      kindLabel: 'UC',
      label: 'Создать задачу',
      description: 'Добавляет открытую задачу в список вызывающего.',
      parent: {
        id: 'example/todo',
        kind: 'module',
        kindLabel: 'Модуль',
        label: 'Задачи',
      },
    });
  });

  it('исходящие группы — по виду ребра в порядке кодовых единиц, концы — по id', () => {
    const { outgoing } = example('example/todo/createTask');
    expect(outgoing.map((group) => group.edge)).toEqual([
      { kind: 'checks', label: 'Проверяет правило' },
      { kind: 'emits', label: 'Публикует' },
      { kind: 'failsWith', label: 'Отказывает ошибкой' },
      { kind: 'touches', label: 'Работает с агрегатом' },
    ]);
    expect(outgoing.map(endIds)).toEqual([
      ['example/todo/task/withinOpenLimit'],
      ['example/todo/task/created'],
      ['example/todo/task/TASK_TOO_MANY_OPEN'],
      ['example/todo/task'],
    ]);
    expect(outgoing.map((group) => [group.total, group.hidden])).toEqual([
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
    ]);
  });

  it('входящая связь экрана: вид uses, у экрана — хозяин example-ui', () => {
    const { incoming } = example('example/todo/createTask');
    expect(incoming.map((group) => group.edge)).toEqual([
      { kind: 'performs', label: 'Выполняет' },
      { kind: 'uses', label: 'Вызывает UC' },
    ]);
    expect(incoming[1]?.ends[0]?.node).toEqual({
      id: 'example-ui/tasks',
      kind: 'screen',
      kindLabel: 'Экран',
      label: 'Мои задачи',
      parent: {
        id: 'example-ui',
        kind: 'uiApp',
        kindLabel: 'Приложение UI',
        label: 'Приложение UI',
      },
    });
  });

  it('без limit — все концы по id; limit режет каждую группу отдельно и считает скрытые', () => {
    const [all] = example('example/todo/task').incoming;
    const ids = endIds(all ?? { ends: [] });
    expect([all?.total, ids.length, all?.hidden]).toEqual([11, 11, 0]);
    expect(ids).toEqual([...ids].sort(GraphId.compare));

    const { outgoing } = example('example/todo/assignTask', { limit: 1 });
    expect(
      outgoing.map((group) => [
        group.edge.kind,
        group.total,
        group.ends.length,
        group.hidden,
      ]),
    ).toEqual([
      ['calls', 1, 1, 0],
      ['checks', 1, 1, 0],
      ['emits', 2, 1, 1],
      ['failsWith', 4, 1, 3],
      ['touches', 1, 1, 0],
    ]);
  });

  it('корень без рёбер: группы пусты, хозяина нет', () => {
    const result = synthetic('island');
    expect(result.outgoing).toEqual([]);
    expect(result.incoming).toEqual([]);
    expect(Object.keys(result.node)).not.toContain('parent');
  });
});

describe('GraphQuery.show: фикстура', () => {
  it('входящие группы показывают все виды, и без пометки, и со значением вне перечисления', () => {
    const { incoming } = synthetic('core/svc');
    expect(incoming.map((group) => group.edge.kind)).toEqual([
      'ask',
      'nav',
      'need',
      'odd',
      'ping',
    ]);
    expect(incoming.map(endIds)).toEqual([
      ['core/box', 'core/caller'],
      ['core/guide'],
      ['core/dep', 'loner'],
      ['core/weird'],
      ['core/pinger'],
    ]);
  });

  it('внешний конец — id без node', () => {
    const [group] = synthetic('core/svc').outgoing;
    expect(group?.edge).toEqual({ kind: 'ask', label: 'Обращается' });
    expect(group?.ends).toEqual([{ id: 'vendor/outside' }]);
  });

  it('рёбра частей показаны у хозяина с owner; свои рёбра хозяина — без owner', () => {
    const { outgoing } = synthetic('shell/page');
    expect(outgoing.map((group) => group.edge.kind)).toEqual(['ask', 'nav']);
    const [ask, nav] = outgoing;
    expect(ask?.total).toBe(2);
    expect(endIds(ask ?? { ends: [] })).toEqual(['core/gate', 'core/peer']);
    expect(ask?.ends[0]?.owner).toEqual({
      id: 'shell/page/btn',
      kind: 'widget',
      kindLabel: 'Виджет',
      label: 'Узел shell/page/btn',
    });
    expect(Object.keys(ask?.ends[1] ?? {})).not.toContain('owner');
    expect(nav?.ends.map((end) => Object.keys(end).includes('owner'))).toEqual([
      false,
    ]);
  });

  it('хозяин: своё ребро раньше ребра части при том же виде и конце; рёбра частей частей и входящие рёбра частей не показаны', () => {
    const { outgoing, incoming } = synthetic('shell');
    expect(
      outgoing.map((group) => [
        group.edge.kind,
        group.ends.map((end) => [end.id, end.owner?.id ?? '-']),
      ]),
    ).toEqual([
      [
        'ask',
        [
          ['core/peer', '-'],
          ['core/peer', 'shell/page'],
        ],
      ],
      ['nav', [['core/gate', 'shell/page']]],
    ]);
    expect(incoming.map((group) => [group.edge.kind, endIds(group)])).toEqual([
      ['need', ['boss']],
    ]);
  });

  it('у самой части рёбра свои: owner нет', () => {
    const [ask] = synthetic('shell/page/btn').outgoing;
    expect(ask?.ends).toHaveLength(1);
    expect(ask?.ends[0]?.id).toBe('core/gate');
    expect(Object.keys(ask?.ends[0] ?? {})).not.toContain('owner');
  });

  it('результат — простые данные: JSON без потерь, без ключей undefined', () => {
    for (const result of [
      synthetic('shell/page'),
      synthetic('core/svc'),
      example('example/todo/createTask'),
    ]) {
      expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result);
    }
  });
});

describe('GraphQuery.show: внешний модуль', () => {
  const graph = new AppGraph({ def: shopWithStock() }).build();
  const show = new GraphQuery(graph).show(nodeOf(graph, 'shop/orders/place'));

  it('external: true — у конца связи внешнего модуля', () => {
    const calls = show.outgoing.find((group) => group.edge.kind === 'calls');

    expect(calls?.ends[0]?.node).toEqual({
      id: 'shop/stock/reserve',
      kind: 'useCase',
      kindLabel: 'UC',
      label: 'Занять',
      external: true,
      parent: {
        id: 'shop/stock',
        kind: 'module',
        kindLabel: 'Модуль',
        label: 'Склад',
        external: true,
      },
    });
  });

  it('у своей цели и её хозяина ключа нет', () => {
    expect(show.node).toEqual({
      id: 'shop/orders/place',
      kind: 'useCase',
      kindLabel: 'UC',
      label: 'Оформить',
      description: 'Оформляет заказ.',
      parent: {
        id: 'shop/orders',
        kind: 'module',
        kindLabel: 'Модуль',
        label: 'Заказы',
      },
    });
  });

  it('external: true — у внешней цели и её хозяина', () => {
    const target = new GraphQuery(graph).show(
      nodeOf(graph, 'shop/stock/reserve'),
    ).node;

    expect(target.external).toBe(true);
    expect(target.parent?.external).toBe(true);
  });
});
