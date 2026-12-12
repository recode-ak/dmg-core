import { describe, expect, it } from 'bun:test';
import { GraphQuery } from './graph-query';
import { exampleGraph, nodeOf, queryGraph } from './query.fixture';

const exampleApp = exampleGraph();
const syntheticApp = queryGraph();

const example = (id: string) =>
  new GraphQuery(exampleApp).whoCalls(nodeOf(exampleApp, id));

const synthetic = (id: string) =>
  new GraphQuery(syntheticApp).whoCalls(nodeOf(syntheticApp, id));

describe('GraphQuery.whoCalls: учебное приложение', () => {
  it('UC другого модуля: вызывающий через calls, у него хозяин — модуль', () => {
    expect(example('example/users/getUser')).toStrictEqual({
      target: {
        id: 'example/users/getUser',
        kind: 'useCase',
        kindLabel: 'UC',
        label: 'Пользователь',
        parent: {
          id: 'example/users',
          kind: 'module',
          kindLabel: 'Модуль',
          label: 'Пользователи',
        },
      },
      total: 2,
      groups: [
        {
          edge: { kind: 'calls', label: 'Вызывает UC' },
          callers: [
            {
              id: 'example/todo/assignTask',
              kind: 'useCase',
              kindLabel: 'UC',
              label: 'Назначить задачу',
              parent: {
                id: 'example/todo',
                kind: 'module',
                kindLabel: 'Модуль',
                label: 'Задачи',
              },
            },
            {
              id: 'example/todo/releaseInactiveAssignees',
              kind: 'job',
              kindLabel: 'Задание',
              label: 'Вернуть задачи неактивных исполнителей',
              parent: {
                id: 'example/todo',
                kind: 'module',
                kindLabel: 'Модуль',
                label: 'Задачи',
              },
            },
          ],
        },
      ],
    });
  });

  it('экран вызывает UC через uses; у экрана хозяин example-ui', () => {
    const { total, groups } = example('example/todo/createTask');
    expect(total).toBe(1);
    expect(groups.map((group) => group.edge)).toEqual([
      { kind: 'uses', label: 'Вызывает UC' },
    ]);
    expect(groups[0]?.callers).toEqual([
      {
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
      },
    ]);
  });
});

describe('GraphQuery.whoCalls: фикстура', () => {
  it('группы — по виду ребра, вызывающие — по id; total — все вызывающие', () => {
    const { total, groups } = synthetic('core/svc');
    expect(total).toBe(3);
    expect(groups.map((group) => group.edge)).toEqual([
      { kind: 'ask', label: 'Обращается' },
      { kind: 'ping', label: 'Пингует' },
    ]);
    expect(groups.map((group) => group.callers.map((c) => c.id))).toEqual([
      ['core/box', 'core/caller'],
      ['core/pinger'],
    ]);
  });

  it('вызывающий двумя видами calls — в обеих группах, total считает его один раз', () => {
    const { total, groups } = synthetic('core/sub');
    expect(
      groups.map((group) => [
        group.edge.kind,
        group.callers.map((caller) => caller.id),
      ]),
    ).toEqual([
      ['ask', ['core/user']],
      ['ping', ['core/user']],
    ]);
    expect(total).toBe(1);
  });

  it('depends, запуск, подписка, навигация и значение вне перечисления — не вызов', () => {
    // К `core/svc` ведут и `need` (dep, loner), и `nav` (guide), и `odd` (weird).
    const callers = synthetic('core/svc').groups.flatMap((g) => g.callers);
    const ids = callers.map((caller) => caller.id);
    for (const other of ['core/dep', 'loner', 'core/guide', 'core/weird']) {
      expect(ids).not.toContain(other);
    }
    expect(synthetic('core/evt1')).toMatchObject({ total: 0, groups: [] });
  });

  it('у core/caller и вызывает, и зависит twin — вызывающий один; зависящий deep не вызывает', () => {
    const { groups } = synthetic('core/caller');
    expect(groups.map((group) => group.callers.map((c) => c.id))).toEqual([
      ['core/twin'],
    ]);
  });

  it('результат — простые данные: JSON без потерь, без ключей undefined', () => {
    for (const result of [
      synthetic('core/svc'),
      example('example/users/getUser'),
    ]) {
      expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result);
    }
  });
});
