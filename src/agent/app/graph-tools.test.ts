import { describe, expect, it } from 'bun:test';
import type { GraphApp } from '#core/graph/domain/graph-app.types';
import type { Graph } from '#core/graph/graph';
import type { GraphProvider } from '#core/graph/graph-provider';
import { UserCaller } from '#core/kernel/caller/caller';
import { AgentExampleAppDef } from '#core/testing/example/agent/agent-example.app';
import { AgentExampleGraph } from '#core/testing/example/agent/agent-example.graph';
import { testTrace, testUuid } from '#core/testing/index';
import { GraphTools } from './graph-tools';

const MARINA = new UserCaller({ uuid: testUuid(1) });
const BOUNDARY =
  'Это карта: что есть и кто с кем связан. Порядка проверок и данных людей в ней нет; сроки и пределы — только те, что названы в описаниях.';
const LIST = 'example-agent/todo/listTasks';
const ASK = 'example-agent/agent/ask — UC «Спросить агента»';

const tools = new GraphTools({ graph: AgentExampleGraph, open: () => true });

const callOn = (set: GraphTools, tool: string, input: unknown) =>
  set.call({
    tool,
    input,
    caller: MARINA,
    trace: testTrace(),
    timeZone: 'Asia/Almaty',
    signal: new AbortController().signal,
  });
const call = (tool: string, input: unknown) => callOn(tools, tool, input);

const answer = (...lines: string[]) => ({
  text: [...lines, '', BOUNDARY].join('\n'),
});

describe('GraphTools: объявление', () => {
  it('набор graph: четыре инструмента', () => {
    const id = {
      type: 'string' as const,
      description:
        'id узла из graph_find, целиком или последние части: todo/listTasks',
    };
    const byId = {
      type: 'object' as const,
      properties: { id },
      required: ['id'],
    };
    expect(tools.name).toBe('graph');
    expect(tools.tools()).toEqual([
      {
        name: 'graph_find',
        description:
          'Найти операцию, экран, правило, событие или процесс приложения по словам из названия или описания. Возьми одно-три слова.',
        input: {
          type: 'object',
          properties: {
            words: { type: 'string', description: 'Слова через пробел' },
          },
          required: ['words'],
        },
      },
      {
        name: 'graph_show',
        description: 'Показать узел карты приложения: что это и с чем связан.',
        input: byId,
      },
      {
        name: 'graph_who_calls',
        description: 'Кто обращается к узлу карты: операции, экраны, агент.',
        input: byId,
      },
      {
        name: 'graph_impact',
        description:
          'Что затронет изменение узла карты: кто от него зависит и что он запускает.',
        input: byId,
      },
    ]);
  });

  it('открыт тому, кому сказал open', async () => {
    const olegOnly = new GraphTools({
      graph: AgentExampleGraph,
      open: async (caller) => caller.subject()?.uuid === testUuid(2),
    });
    expect(await olegOnly.open(MARINA)).toBe(false);
    expect(await olegOnly.open(new UserCaller({ uuid: testUuid(2) }))).toBe(
      true,
    );
  });

  it('без open мимо типов — закрыт', () => {
    // @ts-expect-error open обязателен
    const open = new GraphTools({ graph: AgentExampleGraph }).open(MARINA);
    expect(open).toBe(false);
  });

  it('вместо GraphApp ни AppDef, ни готовый граф не годятся', () => {
    const declared = () => [
      // @ts-expect-error нужен вход графа, а не AppDef
      new GraphTools({ graph: AgentExampleAppDef, open: () => true }),
      // @ts-expect-error нужен вход графа, а не граф
      new GraphTools({ graph: {} as Graph, open: () => true }),
    ];
    expect(declared).toBeDefined();
  });
});

describe('GraphTools: ответы на listTasks', () => {
  it('graph_find', async () => {
    expect(await call('graph_find', { words: 'мои задачи' })).toEqual(
      answer(
        'Найдено — 1',
        `  ${LIST} — UC «Мои задачи» · Неархивные задачи вызывающего (открытые и выполненные) — state целиком, вместе с названием.`,
      ),
    );
  });

  it('graph_show по хвосту id: путей к коду и флага --json нет', async () => {
    expect(await call('graph_show', { id: 'todo/listTasks' })).toEqual(
      answer(
        `Узел ${LIST} — UC «Мои задачи»`,
        'Описание: Неархивные задачи вызывающего (открытые и выполненные) — state целиком, вместе с названием.',
        '',
        'Исходящие связи',
        'Работает с агрегатом (touches) — 1',
        '  example-agent/todo/task — Агрегат «Задача»',
        '',
        'Входящие связи',
        'Читает для агента (agentReads) — 1',
        `  ${ASK}`,
      ),
    );
  });

  it('graph_who_calls называет agent/ask', async () => {
    expect(await call('graph_who_calls', { id: LIST })).toEqual(
      answer(
        `Кто обращается к ${LIST} — UC «Мои задачи»`,
        'Вызывающих — 1',
        '',
        'Читает для агента (agentReads) — 1',
        `  ${ASK}`,
      ),
    );
  });

  it('graph_impact', async () => {
    expect(await call('graph_impact', { id: LIST })).toEqual(
      answer(
        `Затронуто изменением ${LIST} — UC «Мои задачи»`,
        '',
        'Зависят от узла — 1',
        'Глубина 1',
        `  ${ASK} · agentReads`,
        '',
        'Узел запускает — нет',
        '',
        'Итого по видам узлов',
        '  UC — зависят 1',
      ),
    );
  });

  it('show не режет связи пределом', async () => {
    const ends = await call('graph_show', { id: 'example-agent/todo' });
    expect(ends.text).not.toContain('--json');
  });
});

describe('GraphTools: отказы', () => {
  const refused = (text: string) => ({ text, refused: true as const });

  describe.each(['graph_show', 'graph_who_calls', 'graph_impact'])(
    '%s',
    (tool) => {
      it.each([
        ['входа нет', undefined],
        ['вход null', null],
        ['id нет', {}],
        ['id не строка', { id: 1 }],
        ['пустой', { id: '' }],
        ['201 знак', { id: 'a'.repeat(201) }],
      ])('%s', async (_, input) => {
        expect(await call(tool, input)).toEqual(
          refused(`${tool}: нужен id — строка до 200 знаков.`),
        );
      });

      it('негодный id', async () => {
        expect(await call(tool, { id: 'a//b' })).toEqual(
          refused(
            `${tool}: «a//b»: пустой сегмент id. Найди id через graph_find.`,
          ),
        );
      });

      it('нет такого узла — ближайшие', async () => {
        expect(await call(tool, { id: 'todo/listTask' })).toEqual(
          refused(
            [
              `${tool}: нет узла «todo/listTask»; ближайшие:`,
              `  ${LIST} — UC «Мои задачи»`,
              '  example-agent/todo/getTask — UC «Задача»',
              '  example-agent/todo/task — Агрегат «Задача»',
            ].join('\n'),
          ),
        );
      });
    },
  );

  it('200 знаков — ещё id', async () => {
    const found = await call('graph_show', { id: 'a'.repeat(200) });
    expect(found.text).toStartWith('graph_show: нет узла');
  });

  it('неоднозначный id — кандидаты', async () => {
    const found = await call('graph_show', { id: 'assigned' });
    expect(found.refused).toBe(true);
    expect(found.text).toStartWith('graph_show: «assigned» неоднозначен — ');
  });

  it.each([
    ['входа нет', undefined],
    ['words не строка', { words: 5 }],
    ['пусто', { words: '' }],
    ['ни буквы, ни цифры', { words: ' — _ !' }],
  ])('graph_find: %s', async (_, input) => {
    expect(await call('graph_find', input)).toEqual(
      refused('graph_find: назови хотя бы одно слово.'),
    );
  });

  it('graph_find: длиннее 200 знаков', async () => {
    expect(await call('graph_find', { words: 'a'.repeat(201) })).toEqual(
      refused('graph_find: нужны words — строка до 200 знаков.'),
    );
    expect(await call('graph_find', { words: 'я'.repeat(200) })).toEqual({
      text: 'Ничего не нашлось. Возьми другое слово.',
    });
  });

  it('чужое имя', async () => {
    expect(await call('graph_drop', { id: LIST })).toEqual(
      refused('Такого инструмента нет.'),
    );
  });
});

describe('GraphTools: построение', () => {
  it('граф строит первый вызов, а не конструктор, и один раз', async () => {
    let built = 0;
    const counting: GraphProvider = {
      name: 'counting',
      version: '1',
      kinds: () => ({ nodes: [], edges: [] }),
      contribute: () => {
        built++;
        return { nodes: [], edges: [] };
      },
    };
    const graph: GraphApp = { def: AgentExampleAppDef, providers: [counting] };
    const set = new GraphTools({ graph, open: () => true });
    set.open(MARINA);
    set.tools();
    expect(built).toBe(0);
    await callOn(set, 'graph_find', { words: 'задачи' });
    await callOn(set, 'graph_show', { id: 'todo/listTasks' });
    expect(built).toBe(1);
  });

  it('негодный граф строится один раз, дальше — та же ошибка', async () => {
    let built = 0;
    const broken: GraphProvider = {
      name: 'broken',
      version: '1',
      kinds: () => ({ nodes: [], edges: [] }),
      contribute: () => {
        built++;
        throw new Error('негодный граф');
      },
    };
    const set = new GraphTools({
      graph: { def: AgentExampleAppDef, providers: [broken] },
      open: () => true,
    });
    for (const words of ['задачи', 'агент']) {
      await expect(callOn(set, 'graph_find', { words })).rejects.toThrow(
        'негодный граф',
      );
    }
    expect(built).toBe(1);
  });
});
