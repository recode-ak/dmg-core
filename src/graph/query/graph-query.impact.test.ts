import { describe, expect, it } from 'bun:test';
import { CodePaths } from '../docs/code-paths';
import { defaultLayout, TODO_CODE } from '../docs/docs.test-kit';
import { NodeCodeResolver } from '../docs/node-code-resolver';
import { GraphQuery } from './graph-query';
import {
  exampleGraph,
  exampleProviders,
  nodeOf,
  queryGraph,
} from './query.fixture';

const exampleApp = exampleGraph();
const syntheticApp = queryGraph();

const example = (id: string) =>
  new GraphQuery(exampleApp).impact(nodeOf(exampleApp, id));

const synthetic = (id: string) =>
  new GraphQuery(syntheticApp).impact(nodeOf(syntheticApp, id));

type Rows = ReturnType<typeof synthetic>['dependents'];

/** Строка таблицы: глубина, id, предшественник, вид ребра (`-` — подъёма нет ребра). */
const table = (rows: Rows) =>
  rows.map((row) => [
    row.depth,
    row.node.id,
    row.through,
    row.edge?.kind ?? '-',
  ]);

describe('GraphQuery.impact: значения пометки', () => {
  it('calls: вызывающий зависит от вызываемого, глубина 1', () => {
    const result = example('example/users/getUser');
    expect(result.dependents).toStrictEqual([
      {
        node: {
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
        depth: 1,
        through: 'example/users/getUser',
        edge: { kind: 'calls', label: 'Вызывает UC' },
      },
      {
        node: {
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
        depth: 1,
        through: 'example/users/getUser',
        edge: { kind: 'calls', label: 'Вызывает UC' },
      },
      {
        node: {
          id: 'example/task-path/assigned',
          kind: 'processStage',
          kindLabel: 'Этап процесса',
          label: 'Назначает исполнителя',
          parent: {
            id: 'example/task-path',
            kind: 'process',
            kindLabel: 'Процесс',
            label: 'Путь задачи',
          },
        },
        depth: 2,
        through: 'example/todo/assignTask',
        edge: { kind: 'performs', label: 'Выполняет' },
      },
      {
        node: {
          id: 'example/task-release/release',
          kind: 'processStage',
          kindLabel: 'Этап процесса',
          label: 'Программа освобождает задачи',
          parent: {
            id: 'example/task-release',
            kind: 'process',
            kindLabel: 'Процесс',
            label: 'Исполнитель ушёл',
          },
        },
        depth: 2,
        through: 'example/todo/releaseInactiveAssignees',
        edge: { kind: 'performs', label: 'Выполняет' },
      },
      {
        node: {
          id: 'example/task-path',
          kind: 'process',
          kindLabel: 'Процесс',
          label: 'Путь задачи',
          parent: {
            id: 'example',
            kind: 'app',
            kindLabel: 'Приложение',
            label: 'Учебное приложение',
          },
        },
        depth: 3,
        through: 'example/task-path/assigned',
      },
      {
        node: {
          id: 'example/task-release',
          kind: 'process',
          kindLabel: 'Процесс',
          label: 'Исполнитель ушёл',
          parent: {
            id: 'example',
            kind: 'app',
            kindLabel: 'Приложение',
            label: 'Учебное приложение',
          },
        },
        depth: 3,
        through: 'example/task-release/release',
      },
      {
        node: {
          id: 'example/task-path/work',
          kind: 'processStage',
          kindLabel: 'Этап процесса',
          label: 'Задача в работе',
          parent: {
            id: 'example/task-path',
            kind: 'process',
            kindLabel: 'Процесс',
            label: 'Путь задачи',
          },
        },
        depth: 4,
        through: 'example/task-release',
        edge: { kind: 'nests', label: 'Вкладывает процесс' },
      },
    ]);
    expect(result.launches).toEqual([]);
  });

  it('launches: UC запускает событие; экран, слушающий его, не дублируется из «зависят»', () => {
    const { dependents, launches } = example('example/todo/createTask');
    expect(table(dependents)).toEqual([
      [1, 'example/task-path/written', 'example/todo/createTask', 'performs'],
      [1, 'example-ui/tasks', 'example/todo/createTask', 'uses'],
      [2, 'example/task-path', 'example/task-path/written', '-'],
      [2, 'example-ui', 'example-ui/tasks', '-'],
    ]);
    expect(table(launches)).toEqual([
      [1, 'example/todo/task/created', 'example/todo/createTask', 'emits'],
    ]);
  });

  it('launchedBy: подписчик запускается событием, цепочка идёт дальше по запуску', () => {
    const { dependents, launches } = example('example/users/user/removed');
    expect(dependents).toEqual([]);
    expect(table(launches)).toEqual([
      [
        1,
        'example/todo/releaseRemovedUserTasks',
        'example/users/user/removed',
        'subscribes',
      ],
      [
        2,
        'example/todo/task/archived',
        'example/todo/releaseRemovedUserTasks',
        'emits',
      ],
      [
        2,
        'example/todo/task/unassigned',
        'example/todo/releaseRemovedUserTasks',
        'emits',
      ],
    ]);
  });

  it('launchedBy без подъёма: слушающий экран — строка «запускает», хозяин example-ui не добавляется', () => {
    const { dependents, launches } = example('example/todo/task/created');
    expect(dependents).toEqual([]);
    expect(table(launches)).toEqual([
      [1, 'example-ui/tasks', 'example/todo/task/created', 'listens'],
    ]);
  });

  it('вид без пометки не обходится: модуль, связанный только dependsOn, — пусто', () => {
    const result = example('example/users');
    expect(result.dependents).toEqual([]);
    expect(result.launches).toEqual([]);
    expect(result.totals).toEqual([]);
  });
});

describe('GraphQuery.impact: глубина, предшественник, порядок', () => {
  it('агрегат: одиннадцать UC/ER/Job на глубине 1, экран на 2 через createTask, а не listTasks', () => {
    const { dependents } = example('example/todo/task');
    expect(dependents).toHaveLength(20);
    expect(table(dependents.slice(0, 11))).toEqual(
      [
        'archiveDoneTasks',
        'assignTask',
        'completeTask',
        'completeTasks',
        'createTask',
        'getTask',
        'getTaskAssignee',
        'listAssignedTasks',
        'listTasks',
        'releaseInactiveAssignees',
        'releaseRemovedUserTasks',
      ].map((name) => [
        1,
        `example/todo/${name}`,
        'example/todo/task',
        'touches',
      ]),
    );
    expect(table(dependents.slice(11))).toEqual([
      [2, 'example/task-path/assigned', 'example/todo/assignTask', 'performs'],
      [
        2,
        'example/task-path/cleanup',
        'example/todo/archiveDoneTasks',
        'performs',
      ],
      [2, 'example/task-path/work', 'example/todo/completeTask', 'performs'],
      [2, 'example/task-path/written', 'example/todo/createTask', 'performs'],
      [
        2,
        'example/task-release/release',
        'example/todo/releaseInactiveAssignees',
        'performs',
      ],
      [2, 'example-ui/tasks', 'example/todo/createTask', 'uses'],
      [3, 'example/task-path', 'example/task-path/assigned', '-'],
      [3, 'example/task-release', 'example/task-release/release', '-'],
      [3, 'example-ui', 'example-ui/tasks', '-'],
    ]);
  });

  it('узел из нескольких слоёв — на минимальной глубине; предшественник — меньший id слоя, при равенстве — меньший вид ребра', () => {
    // nav (guide) и odd (weird) к цели не обходятся — строк нет; зависимый
    // caller запускает evtc, но «запускает» считается только от цели.
    const { dependents, launches } = synthetic('core/svc');
    expect(launches).toEqual([]);
    expect(table(dependents)).toEqual([
      [1, 'core/box', 'core/svc', 'ask'],
      [1, 'core/caller', 'core/svc', 'ask'],
      [1, 'core/dep', 'core/svc', 'need'],
      [1, 'core/pinger', 'core/svc', 'ping'],
      [1, 'loner', 'core/svc', 'need'],
      // deep зависит от caller (слой 1) и outer (слой 2): глубина 2, через caller.
      [2, 'core/deep', 'core/caller', 'need'],
      [2, 'core/outer', 'core/dep', 'need'],
      // twin: caller и dep из слоя 1 — меньший caller; рёбра ask и need — ask.
      [2, 'core/twin', 'core/caller', 'ask'],
    ]);
  });

  it('два прогона дают одно и то же; результат — простые данные', () => {
    const query = new GraphQuery(syntheticApp);
    const target = nodeOf(syntheticApp, 'core/svc');
    const first = query.impact(target);
    expect(query.impact(target)).toStrictEqual(first);
    expect(JSON.parse(JSON.stringify(first))).toStrictEqual(first);
    expect(
      JSON.parse(JSON.stringify(example('example/todo/task'))),
    ).toStrictEqual(example('example/todo/task'));
  });
});

describe('GraphQuery.impact: подъём к хозяину', () => {
  it('часть → хозяин → его хозяин, затем связи хозяина: глубина +1 на шаг, у подъёма ребра нет', () => {
    const { dependents } = synthetic('core/gate');
    expect(table(dependents)).toEqual([
      [1, 'shell/page/btn', 'core/gate', 'ask'],
      [2, 'shell/page', 'shell/page/btn', '-'],
      [3, 'shell', 'shell/page', '-'],
      [4, 'boss', 'shell', 'need'],
    ]);
    expect(Object.keys(dependents[1] ?? {})).not.toContain('edge');
  });

  it('хозяин достигается из части и ребром, и подъёмом — строка через ребро: подъём последним', () => {
    expect(table(synthetic('core/box/tab').dependents)).toEqual([
      [1, 'core/box', 'core/box/tab', 'need'],
    ]);
  });

  it('сама цель-часть поднимается к хозяину: глубина 1', () => {
    expect(table(synthetic('shell/page/btn').dependents)).toEqual([
      [1, 'shell/page', 'shell/page/btn', '-'],
      [2, 'shell', 'shell/page', '-'],
      [3, 'boss', 'shell', 'need'],
    ]);
    expect(table(synthetic('shell/page').dependents)).toEqual([
      [1, 'shell', 'shell/page', '-'],
      [2, 'boss', 'shell', 'need'],
    ]);
  });
});

describe('GraphQuery.impact: «запускает»', () => {
  it('цепочка запуска и подписки: событие → подписчики на одном слое → следующее событие', () => {
    const { dependents, launches } = synthetic('core/pub');
    expect(dependents).toEqual([]);
    expect(table(launches)).toEqual([
      [1, 'core/evt1', 'core/pub', 'fire'],
      [2, 'core/both', 'core/evt1', 'hear'],
      [2, 'core/sub', 'core/evt1', 'hear'],
      [3, 'core/evt2', 'core/sub', 'fire'],
    ]);
  });

  it('узел из «зависят» в «запускает» не дублируется; вызов подписчика не каскадит', () => {
    // `core/both` зависит от `core/evt1` и подписан на него; `core/user`
    // вызывает подписчика `core/sub` — в «запускает» цели он не попадает.
    const { dependents, launches } = synthetic('core/evt1');
    expect(table(dependents)).toEqual([[1, 'core/both', 'core/evt1', 'need']]);
    expect(table(launches)).toEqual([
      [1, 'core/sub', 'core/evt1', 'hear'],
      [2, 'core/evt2', 'core/sub', 'fire'],
    ]);
    const all = [...dependents, ...launches].map((row) => row.node.id);
    expect(all).not.toContain('core/user');
  });
});

describe('GraphQuery.impact: циклы', () => {
  it('цикл depends терминируется, цели в строках нет', () => {
    const { dependents, launches } = synthetic('ring/red');
    expect(table(dependents)).toEqual([
      [1, 'ring/blue', 'ring/red', 'need'],
      [2, 'ring/green', 'ring/blue', 'need'],
    ]);
    expect(launches).toEqual([]);
  });

  it('цикл запуска и подписки терминируется в обе стороны, цели в строках нет', () => {
    expect(table(synthetic('wave/up').launches)).toEqual([
      [1, 'wave/down', 'wave/up', 'fire'],
    ]);
    expect(table(synthetic('wave/down').launches)).toEqual([
      [1, 'wave/up', 'wave/down', 'hear'],
    ]);
  });
});

describe('GraphQuery.impact: totals', () => {
  it('по виду узла: сколько зависящих и сколько запускаемых', () => {
    expect(synthetic('core/svc').totals).toEqual([
      { kind: 'area', kindLabel: 'Область', dependents: 1, launches: 0 },
      { kind: 'panel', kindLabel: 'Панель', dependents: 1, launches: 0 },
      { kind: 'unit', kindLabel: 'Единица', dependents: 6, launches: 0 },
    ]);
    expect(synthetic('core/evt1').totals).toEqual([
      { kind: 'unit', kindLabel: 'Единица', dependents: 1, launches: 2 },
    ]);
  });
});

describe('GraphQuery.impact: пути к коду', () => {
  const files = [TODO_CODE.ucDomain, TODO_CODE.ucBackend];
  const withCode = () =>
    new GraphQuery(
      exampleApp,
      NodeCodeResolver.of(
        exampleProviders(),
        CodePaths.of(defaultLayout(), files),
      ),
    );

  it('с резолвером код есть у цели и у узлов строк, без него — поля `code` нет', () => {
    const target = nodeOf(exampleApp, 'example/todo/task/withinOpenLimit');
    const result = withCode().impact(target);
    expect(result.target.code).toEqual({
      searched: false,
      paths: [],
      reasons: [],
    });
    expect(result.dependents[0]?.node.code).toEqual({
      searched: true,
      paths: files,
      reasons: [],
    });
    expect(result.dependents[1]?.node.code).toEqual({
      searched: false,
      paths: [],
      reasons: [],
    });

    const plain = new GraphQuery(exampleApp).impact(target);
    expect(Object.keys(plain.target)).not.toContain('code');
    for (const row of plain.dependents) {
      expect(Object.keys(row.node)).not.toContain('code');
    }
  });
});
