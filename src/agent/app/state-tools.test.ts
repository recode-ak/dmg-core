import { describe, expect, it, spyOn } from 'bun:test';
import { CodePaths } from '#core/graph/docs/code-paths';
import { defaultLayout, TODO_CODE } from '#core/graph/docs/docs.test-kit';
import { StateDocs } from '#core/graph/docs/state-docs';
import type { Graph } from '#core/graph/graph';
import { UserCaller } from '#core/kernel/caller/caller';
import { AgentExampleAppDef } from '#core/testing/example/agent/agent-example.app';
import { AgentExampleGraph } from '#core/testing/example/agent/agent-example.graph';
import { testTrace, testUuid } from '#core/testing/index';
import { StateTools } from './state-tools';

const MARINA = new UserCaller({ uuid: testUuid(1) });
const MAP =
  'Это карта: что есть и кто с кем связан. Порядка проверок, сроков, пределов и данных людей в ней нет.';

const tools = new StateTools({ graph: AgentExampleGraph, open: () => true });

const callOn = (set: StateTools, tool: string, input: unknown) =>
  set.call({
    tool,
    input,
    caller: MARINA,
    trace: testTrace(),
    signal: new AbortController().signal,
  });
const call = (tool: string, input: unknown) => callOn(tools, tool, input);
const page = (path: unknown) => call('state_page', { page: path });
const textOf = async (path: string) => (await page(path)).text;

const refused = (text: string) => ({ text, refused: true as const });

/** Пути ссылок на страницы в тексте, без фрагмента. */
const links = (text: string) =>
  [...text.matchAll(/\]\(([^()\s#:]+\.md)(?:#[^()\s]*)?\)/g)].map(
    (m) => m[1] as string,
  );

describe('StateTools: объявление', () => {
  it('набор state: оглавление и страница', () => {
    expect(tools.name).toBe('state');
    expect(tools.tools()).toEqual([
      {
        name: 'state_index',
        description:
          'Оглавление описания приложения: модули и процессы со ссылками на страницы.',
        input: { type: 'object', properties: {} },
      },
      {
        name: 'state_page',
        description:
          'Страница описания приложения: назначение, связи, кому доступно, поля, отказы.',
        input: {
          type: 'object',
          properties: {
            page: {
              type: 'string',
              description: 'Путь из ссылки или полный id узла',
            },
          },
          required: ['page'],
        },
      },
    ]);
  });

  it('открыт тому, кому сказал open; без него мимо типов — закрыт', () => {
    const olegOnly = new StateTools({
      graph: AgentExampleGraph,
      open: (caller) => caller.subject()?.uuid === testUuid(2),
    });
    expect(olegOnly.open(MARINA)).toBe(false);
    expect(olegOnly.open(new UserCaller({ uuid: testUuid(2) }))).toBe(true);
    // @ts-expect-error open обязателен
    expect(new StateTools({ graph: AgentExampleGraph }).open(MARINA)).toBe(
      false,
    );
  });

  it('вместо GraphApp ни AppDef, ни готовый граф не годятся', () => {
    const declared = () => [
      // @ts-expect-error нужен вход графа, а не AppDef
      new StateTools({ graph: AgentExampleAppDef, open: () => true }),
      // @ts-expect-error нужен вход графа, а не граф
      new StateTools({ graph: {} as Graph, open: () => true }),
    ];
    expect(declared).toBeDefined();
  });
});

describe('StateTools: страницы', () => {
  it('оглавление: без маркера, граница своя, ссылки от корня', async () => {
    const { text } = await call('state_index', {});
    expect(text).toStartWith(`# Состояние приложения\n\n${MAP}\n\n`);
    expect(text).toContain('[Задачи](example-agent/todo/index.md)');
    expect(text).not.toContain('dmg-core docs gen');
    expect(text).not.toContain('Код:');
  });

  it('по пути: ссылки вверх и на соседей — от корня, якорь цел', async () => {
    const todo = await textOf('example-agent/todo/index.md');
    expect(todo).toStartWith(`# Задачи\n\n${MAP}\n\n`);
    expect(todo).toContain('[Пользователи](example-agent/users/index.md)');
    expect(todo).toContain('[Задача](example-agent/todo/task.md)');
    expect(todo).toContain(
      '[Задача в архиве](example-agent/todo/events.md#task/archived)',
    );
  });

  it('по ссылке с якорем', async () => {
    expect(await page('example-agent/todo/events.md#task/archived')).toEqual(
      await page('example-agent/todo/events.md'),
    );
  });

  it.each([
    ['операции', 'example-agent/todo/listTasks', 'listTasks.md'],
    ['события', 'example-agent/todo/task/created', 'events.md'],
    ['модуля', 'example-agent/todo', 'index.md'],
  ])('по id %s', async (_, id, file) => {
    expect(await page(id)).toEqual(await page(`example-agent/todo/${file}`));
  });

  it('по id корня — оглавление', async () => {
    expect(await page('example-agent')).toEqual(await call('state_index', {}));
  });

  it('каждая ссылка примера открывается', async () => {
    const all = new StateDocs(AgentExampleGraph).files().map((f) => f.path);
    let seen = 0;
    for (const path of all) {
      for (const link of links(await textOf(path))) {
        seen++;
        expect(all).toContain(link);
      }
    }
    expect(seen).toBeGreaterThan(100);
  });

  it('с codePaths — «Код:» есть, граница прежняя', async () => {
    const coded = new StateTools({
      graph: AgentExampleGraph,
      open: () => true,
      codePaths: CodePaths.of(defaultLayout(), Object.values(TODO_CODE)),
    });
    const { text } = await callOn(coded, 'state_page', {
      page: 'example-agent/todo/createTask',
    });
    expect(text).toContain('create-task.uc.ts');
    const module = await callOn(coded, 'state_page', {
      page: 'example-agent/todo',
    });
    expect(module.text).toContain(StateDocs.BOUNDARY);
    expect(module.text).not.toContain(MAP);
  });

  it('без codePaths «Код:» нет ни на одной странице', async () => {
    for (const { path } of new StateDocs(AgentExampleGraph).files()) {
      expect(await textOf(path)).not.toContain('Код:');
    }
  });
});

describe('StateTools: отказы', () => {
  it.each([
    ['входа нет', undefined],
    ['вход null', null],
    ['page нет', {}],
    ['не строка', { page: 1 }],
    ['пусто', { page: '' }],
    ['201 знак', { page: 'a'.repeat(201) }],
  ])('%s', async (_, input) => {
    expect(await call('state_page', input)).toEqual(
      refused('state_page: нужен page — строка до 200 знаков.'),
    );
  });

  it('нет страницы — похожие без учёта регистра', async () => {
    expect(await page('LISTtask')).toEqual(
      refused(
        [
          'state_page: нет страницы «LISTtask». Похожие:',
          '  example-agent/todo/listTasks.md',
        ].join('\n'),
      ),
    );
  });

  it('похожих — не больше десяти', async () => {
    const { text } = await page('todo');
    expect(text.split('\n')).toHaveLength(11);
  });

  it.each(['нет-такой', 'a'.repeat(200), '#якорь'])(
    'похожих нет: %s',
    async (input) => {
      expect(await page(input)).toEqual(
        refused(`state_page: нет страницы «${input}». Начни с state_index.`),
      );
    },
  );

  it('чужое имя', async () => {
    expect(await call('state_drop', {})).toEqual(
      refused('Такого инструмента нет.'),
    );
  });
});

describe('StateTools: построение', () => {
  it('страницы строит первый вызов, а не конструктор, и один раз', async () => {
    const files = spyOn(StateDocs.prototype, 'files');
    try {
      const set = new StateTools({
        graph: AgentExampleGraph,
        open: () => true,
      });
      set.open(MARINA);
      set.tools();
      expect(files).toHaveBeenCalledTimes(0);
      await callOn(set, 'state_index', {});
      await callOn(set, 'state_page', { page: 'example-agent/todo' });
      expect(files).toHaveBeenCalledTimes(1);
    } finally {
      files.mockRestore();
    }
  });
});
