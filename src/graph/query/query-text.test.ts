import { describe, expect, test } from 'bun:test';
import { CodePaths } from '../docs/code-paths';
import { defaultLayout, TODO_CODE } from '../docs/docs.test-kit';
import { NodeCodeResolver } from '../docs/node-code-resolver';
import type { NodeCode } from '../docs/node-code-resolver.types';
import { AppGraph } from '../domain/app-graph';
import { shopWithStock } from '../external.test-kit';
import { GraphQuery } from './graph-query';
import type {
  QueryNode,
  ShowResult,
  WhoCallsResult,
} from './graph-query.types';
import {
  exampleGraph,
  exampleProviders,
  nodeOf,
  queryGraph,
} from './query.fixture';
import { QueryText } from './query-text';

const text = new QueryText();
const example = exampleGraph();
const synthetic = queryGraph();

/** Запросы учебного приложения с путями кода: файлы есть только у `todo/createTask` и агрегата `task`. */
const withCode = new GraphQuery(
  example,
  NodeCodeResolver.of(
    exampleProviders(),
    CodePaths.of(defaultLayout(), Object.values(TODO_CODE)),
  ),
);
const plain = new GraphQuery(example);
const toy = new GraphQuery(synthetic);

const exampleNode = (id: string) => nodeOf(example, id);
const toyNode = (id: string) => nodeOf(synthetic, id);

const NO_CODE: NodeCode = { searched: false, paths: [], reasons: [] };

/** Узел ответа с заданным результатом поиска кода. */
const withPaths = (id: string, code: NodeCode): QueryNode => ({
  id,
  kind: 'unit',
  kindLabel: 'Единица',
  label: `Узел ${id}`,
  code,
});

/** `show` с одной входящей группой из узлов по одному на вариант кода. */
const showOf = (target: QueryNode, ...ends: QueryNode[]): ShowResult => ({
  node: { ...target, description: 'Описание.' },
  outgoing: [],
  incoming: [
    {
      edge: { kind: 'ask', label: 'Обращается' },
      total: ends.length,
      hidden: 0,
      ends: ends.map((node) => ({ id: node.id, node })),
    },
  ],
});

const whoCallsOf = (target: QueryNode): WhoCallsResult => ({
  target,
  total: 0,
  groups: [],
});

describe('QueryText: полные тексты', () => {
  test('show createTask: связи в обе стороны, пути у UC и агрегата', () => {
    const lines = text.show(
      withCode.show(exampleNode('example/todo/createTask')),
    );
    expect(lines.join('\n')).toBe(
      [
        'Узел example/todo/createTask — UC «Создать задачу»',
        'Код: src/platform/domain/todo/task/uc/create-task.uc.ts, src/backend/todo/task/uc/create-task.uc.ts',
        'Описание: Добавляет открытую задачу в список вызывающего.',
        '',
        'Исходящие связи',
        'Проверяет правило (checks) — 1',
        '  example/todo/task/withinOpenLimit — Доменное правило «Открытых задач меньше предела»',
        'Публикует (emits) — 1',
        '  example/todo/task/created — Событие «Задача создана»',
        'Отказывает ошибкой (failsWith) — 1',
        '  example/todo/task/TASK_TOO_MANY_OPEN — Ошибка «Слишком много открытых задач»',
        'Работает с агрегатом (touches) — 1',
        '  example/todo/task — Агрегат «Задача» · Код: src/platform/domain/todo/task/task.ar.ts',
        '',
        'Входящие связи',
        'Выполняет (performs) — 1',
        '  example/task-path/written — Этап процесса «Записывает задачу»',
        'Вызывает UC (uses) — 1',
        '  example-ui/tasks — Экран «Мои задачи»',
        '',
        `${QueryText.BOUNDARY}`,
      ].join('\n'),
    );
  });

  test('who-calls getUser: промах отличается от «не ищется», причины — в шапке', () => {
    const lines = text.whoCalls(
      withCode.whoCalls(exampleNode('example/users/getUser')),
    );
    expect(lines.join('\n')).toBe(
      [
        'Кто обращается к example/users/getUser — UC «Пользователь»',
        'Код: не найден — нет `*.uc.ts` для «getUser» под src/platform/domain/users; нет `*.uc.ts` для «getUser» под src/backend/users',
        'Вызывающих — 2',
        '',
        'Вызывает UC (calls) — 2',
        '  example/todo/assignTask — UC «Назначить задачу» · Код: не найден',
        '  example/todo/releaseInactiveAssignees — Задание «Вернуть задачи неактивных исполнителей» · Код: не найден',
        '',
        QueryText.BOUNDARY,
      ].join('\n'),
    );
  });

  test('impact createTask: глубины, «запускает», итог по видам в порядке totals', () => {
    const lines = text.impact(
      withCode.impact(exampleNode('example/todo/createTask')),
    );
    expect(lines.join('\n')).toBe(
      [
        'Затронуто изменением example/todo/createTask — UC «Создать задачу»',
        'Код: src/platform/domain/todo/task/uc/create-task.uc.ts, src/backend/todo/task/uc/create-task.uc.ts',
        '',
        'Зависят от узла — 4',
        'Глубина 1',
        '  example/task-path/written — Этап процесса «Записывает задачу» · performs',
        '  example-ui/tasks — Экран «Мои задачи» · uses',
        'Глубина 2',
        '  example/task-path — Процесс «Путь задачи» · хозяин узла example/task-path/written · Код: не найден',
        '  example-ui — Приложение UI «Приложение UI» · хозяин узла example-ui/tasks',
        '',
        'Узел запускает — 1',
        'Глубина 1',
        '  example/todo/task/created — Событие «Задача создана» · emits',
        '',
        'Итого по видам узлов',
        '  Событие — запускает 1',
        '  Процесс — зависят 1',
        '  Этап процесса — зависят 1',
        '  Экран — зависят 1',
        '  Приложение UI — зависят 1',
        '',
        QueryText.BOUNDARY,
      ].join('\n'),
    );
  });
});

describe('QueryText: пометки пути', () => {
  const found: NodeCode = {
    searched: true,
    paths: ['src/a.ts', 'src/b.ts'],
    reasons: [],
  };
  const miss: NodeCode = {
    searched: true,
    paths: [],
    reasons: ['нет a', 'нет b'],
  };
  const partial: NodeCode = {
    searched: true,
    paths: ['src/a.ts'],
    reasons: ['нет b'],
  };
  const optional: NodeCode = { searched: true, paths: [], reasons: [] };
  const target = withPaths('t', NO_CODE);

  test('хвост строки узла: не ищется и optional — без хвоста, найден, промах — без причин, частично', () => {
    const cases: [NodeCode, string][] = [
      [NO_CODE, ''],
      [optional, ''],
      [found, ' · Код: src/a.ts, src/b.ts'],
      [miss, ' · Код: не найден'],
      [partial, ' · Код: src/a.ts; найдены не все'],
    ];
    const rows = cases.map(
      ([code]) => text.show(showOf(target, withPaths('x/n', code)))[5],
    );
    expect(rows).toEqual(
      cases.map(([, tail]) => `  x/n — Единица «Узел x/n»${tail}`),
    );
  });

  test('шапка цели: не ищется и optional — без «Код:», найден, промах и частично — с причинами', () => {
    const cases: [NodeCode, string | undefined][] = [
      [NO_CODE, undefined],
      [optional, undefined],
      [found, 'Код: src/a.ts, src/b.ts'],
      [miss, 'Код: не найден — нет a; нет b'],
      [partial, 'Код: src/a.ts; найдены не все — нет b'],
    ];
    const headers = cases.map(([code]) => {
      const lines = text.whoCalls(whoCallsOf(withPaths('t', code)));
      expect(lines[0]).toBe('Кто обращается к t — Единица «Узел t»');
      return lines[1]?.startsWith('Код:') ? lines[1] : undefined;
    });
    expect(headers).toEqual(cases.map(([, header]) => header));
  });
});

describe('QueryText: show', () => {
  test('limit: заголовок «показано», строки группы и «… ещё N»', () => {
    const lines = text.show(
      plain.show(exampleNode('example/todo/task'), { limit: 3 }),
    );
    const at = lines.indexOf('Работает с агрегатом (touches) — 11, показано 3');
    expect(at).toBeGreaterThan(0);
    expect(lines.slice(at + 1, at + 5)).toEqual([
      '  example/todo/archiveDoneTasks — Задание «Архивировать выполненные задачи»',
      '  example/todo/assignTask — UC «Назначить задачу»',
      '  example/todo/completeTask — UC «Выполнить задачу»',
      '  … ещё 8 (полный список — флаг --json)',
    ]);
  });

  test('ребро части хозяина — «из <owner>»; внешний конец — «внешняя ссылка»', () => {
    const shell = text.show(toy.show(toyNode('shell')));
    expect(shell).toContain('Обращается (ask) — 2');
    expect(shell).toContain('  core/peer — Единица «Узел core/peer»');
    expect(shell).toContain(
      '  core/peer — Единица «Узел core/peer» · из shell/page',
    );
    expect(shell).toContain(
      '  core/gate — Единица «Узел core/gate» · из shell/page',
    );
    const svc = text.show(toy.show(toyNode('core/svc')));
    expect(svc).toContain('  vendor/outside — внешняя ссылка');
  });

  test('пустая сторона не печатается; обе пусты — «Связей нет.»', () => {
    const boss = text.show(toy.show(toyNode('boss')));
    expect(boss).toContain('Исходящие связи');
    expect(boss).not.toContain('Входящие связи');
    const island = text.show(toy.show(toyNode('island')));
    expect(island).toContain('Связей нет.');
    expect(island).not.toContain('Исходящие связи');
    expect(island).not.toContain('Входящие связи');
  });
});

describe('QueryText: who-calls и impact', () => {
  test('нет вызывающих — «Вызывающих нет (по связям графа).»', () => {
    const lines = text.whoCalls(toy.whoCalls(toyNode('island')));
    expect(lines).toContain('Вызывающих нет (по связям графа).');
    expect(lines.some((line) => line.startsWith('Вызывающих —'))).toBe(false);
  });

  test('нет зависящих и запускаемых — «— нет», подзаголовков глубины нет', () => {
    const lines = text.impact(toy.impact(toyNode('island')));
    expect(lines).toContain('Зависят от узла — нет');
    expect(lines).toContain('Узел запускает — нет');
    expect(lines.some((line) => line.startsWith('Глубина'))).toBe(false);
  });

  test('подъём к хозяину — «хозяин узла», «через» только с глубины 2', () => {
    const lines = text.impact(toy.impact(toyNode('core/gate')));
    const at = lines.indexOf('Зависят от узла — 4');
    expect(at).toBeGreaterThan(0);
    expect(lines.slice(at + 1, at + 9)).toEqual([
      'Глубина 1',
      '  shell/page/btn — Виджет «Узел shell/page/btn» · ask',
      'Глубина 2',
      '  shell/page — Панель «Узел shell/page» · хозяин узла shell/page/btn',
      'Глубина 3',
      '  shell — Область «Узел shell» · хозяин узла shell/page',
      'Глубина 4',
      '  boss — Единица «Узел boss» · need · через shell',
    ]);
  });

  test('«запускает» с глубины 2 — вид ребра и «через»; итог опускает нулевую часть', () => {
    const lines = text.impact(toy.impact(toyNode('core/evt1')));
    expect(lines).toContain('  core/sub — Единица «Узел core/sub» · hear');
    expect(lines).toContain(
      '  core/evt2 — Единица «Узел core/evt2» · fire · через core/sub',
    );
    expect(lines).toContain('  Единица — зависят 1, запускает 2');
    const gate = text.impact(toy.impact(toyNode('core/gate')));
    expect(gate).toContain('  Панель — зависят 1');
  });
});

describe('QueryText: внешний модуль', () => {
  const app = new AppGraph({ def: shopWithStock() });
  const graph = app.build();
  const query = new GraphQuery(
    graph,
    NodeCodeResolver.of(
      app.providers(),
      CodePaths.of(defaultLayout(), Object.values(TODO_CODE)),
    ),
  );
  const node = (id: string) => nodeOf(graph, id);

  test('show внешнего модуля — хвост в шапке', () => {
    expect(text.show(query.show(node('shop/stock')))[0]).toBe(
      'Узел shop/stock — Модуль «Склад» · внешний модуль',
    );
  });

  test('show своего UC — внешний конец связи помечен, цель — нет', () => {
    const lines = text.show(query.show(node('shop/orders/place')));

    expect(lines[0]).toBe('Узел shop/orders/place — UC «Оформить»');
    expect(lines).toContain(
      '  shop/stock/reserve — UC «Занять» · внешний модуль',
    );
  });

  test('impact внешней операции: цель помечена, свои зависящие — нет', () => {
    const lines = text.impact(query.impact(node('shop/stock/reserve')));

    expect(lines[0]).toBe(
      'Затронуто изменением shop/stock/reserve — UC «Занять» · внешний модуль',
    );
    const own = lines.filter((line) => line.includes('shop/orders'));
    expect(own.length).toBeGreaterThan(0);
    for (const line of own) expect(line).not.toContain('внешний модуль');
  });

  test('у внешней операции строки «Код:» нет', () => {
    const lines = text.show(query.show(node('shop/stock/reserve')));

    expect(lines.slice(0, 2)).toEqual([
      'Узел shop/stock/reserve — UC «Занять» · внешний модуль',
      'Описание: Занимает позицию.',
    ]);
  });
});

describe('QueryText: своя граница', () => {
  const own = new QueryText('Своя граница.');
  const results = {
    show: () => own.show(plain.show(exampleNode('example/todo/createTask'))),
    whoCalls: () =>
      own.whoCalls(plain.whoCalls(exampleNode('example/users/getUser'))),
    'whoCalls без вызывающих': () =>
      own.whoCalls(whoCallsOf(withPaths('a', NO_CODE))),
    impact: () =>
      own.impact(plain.impact(exampleNode('example/todo/createTask'))),
  };

  test.each(Object.entries(results))('%s кончается ей', (_, print) => {
    const lines = print();
    expect(lines.slice(-2)).toEqual(['', 'Своя граница.']);
    expect(lines).not.toContain(QueryText.BOUNDARY);
  });
});
