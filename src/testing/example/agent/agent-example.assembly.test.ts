import { describe, expect, it, spyOn } from 'bun:test';
import {
  type AgentModel,
  GraphTools,
  StateTools,
  TalkMemoryRepo,
  type ToolSet,
} from '#core/agent/app/index';
import { InProcReplayStore } from '#core/app/replay/replay-store';
import {
  expectOk,
  ScriptedAgentModel,
  type ScriptedReply,
  type TempDir,
  testTrace,
  testUuid,
  useTempDir,
} from '#core/testing/index';
import { MemoryLogger } from '#core/testing/memory-logger';
import type { AppUser } from '../platform/kernel/app-user';
import { AgentExampleApp } from './agent-example.assembly';
import { AgentExampleGraph } from './agent-example.graph';
import { AgentExampleHelpTools } from './agent-example.help-tools';
import {
  AGENT_EXAMPLE_PROMPT,
  AGENT_EXAMPLE_RULES,
} from './agent-example.prompt';

const MARINA = testUuid(1);
const OLEG = testUuid(2);
/** 24 декабря 2026 г., 18:05 в Алматы. */
const NOW = Date.UTC(2026, 11, 24, 13, 5);

// Приметные строки: их ищем во всём содержимом места.
const TITLE = 'НАЗВАНИЕ-ЗАДАЧИ-7Q';
const QUESTION = 'ВОПРОС-ЧЕЛОВЕКА-7Q';
const ANSWER = 'ОТВЕТ-АГЕНТА-7Q';
const KEY = 'КЛЮЧ-МОДЕЛИ-7Q';

const text = (value: string): ScriptedReply => ({
  kind: 'text',
  text: value,
});

/** Обращение с вызовами: `[имя, вход]`. */
const calls = (...list: [string, unknown][]): ScriptedReply => ({
  kind: 'calls',
  calls: list.map(([tool, input], i) => ({ id: `c${i + 1}`, tool, input })),
});

/** Чтения обоих видов: свои задачи, чужая учётная запись, кнопка. */
const reading = calls(
  ['todo__listTasks', {}],
  ['users__getUser', { userId: OLEG }],
  ['offer_place', { place: 'tasks' }],
);

async function assemble(
  dir: TempDir,
  replies: readonly ScriptedReply[],
  sets: readonly ToolSet<AppUser>[] = [],
  /** Обёртка продукта вокруг подключения модели. */
  wrap: (model: AgentModel) => AgentModel = (model) => model,
) {
  const model = new ScriptedAgentModel(...replies);
  const logger = new MemoryLogger();
  const app = new AgentExampleApp(
    { mode: 'test', dataDir: dir.path, users: [MARINA, OLEG] },
    { model: wrap(model), logger, clock: () => NOW, sets },
  );
  const callerOf = async (uuid: string) =>
    expectOk(await app.callers.resolve(uuid, testTrace()));
  const send = async (
    module: string,
    uc: string,
    input: object,
    uuid = MARINA,
    trace = testTrace(),
  ) =>
    app.api.dispatchByName(
      module,
      { uc, input: input as never },
      await callerOf(uuid),
      trace,
    );
  const task = async (title: string, uuid = MARINA) =>
    (
      expectOk(await send('todo', 'createTask', { title }, uuid)) as {
        taskId: string;
      }
    ).taskId;
  const ask = async (
    question = QUESTION,
    trace = testTrace('r-ask'),
    uuid = MARINA,
  ) => send('agent', 'ask', { text: question, fresh: false }, uuid, trace);
  return { app, model, logger, send, task, ask };
}

/** Всё, что модель получила в ответ на вызовы последнего обращения. */
function answered(model: ScriptedAgentModel, request = 1) {
  const last = model.requests[request]?.messages.at(-1);
  if (last?.role !== 'tools') throw new Error('нет ответов инструментов');
  return last.results;
}

async function read(dir: TempDir, pattern: string): Promise<string> {
  let all = '';
  for (const file of new Bun.Glob(pattern).scanSync(dir.path)) {
    all += await Bun.file(dir.file(file)).text();
  }
  return all;
}

type Line = {
  module: string;
  op: string;
  trace: unknown;
  input: unknown;
  result: unknown;
  writes: { aggregate: string; changes: { path: string; to?: unknown }[] }[];
};

async function oplog(dir: TempDir, op: string): Promise<Line[]> {
  const all = await read(dir, 'oplog/*.jsonl');
  return all
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Line)
    .filter((line) => line.op === op);
}

describe('example-agent: чтения приложения', () => {
  const dir = useTempDir('agent-example-');

  it('listTasks отдаёт задачи спросившего, не чужие', async () => {
    const app = await assemble(dir(), [
      calls(['todo__listTasks', {}]),
      text(ANSWER),
    ]);
    const mine = await app.task(TITLE);
    const theirs = await app.task(TITLE, OLEG);
    await app.ask();

    const [result] = answered(app.model);
    expect(result?.text).toContain(mine);
    expect(result?.text).not.toContain(theirs);
  });

  it('чужой getUser — отказ словами, без payload', async () => {
    const app = await assemble(dir(), [
      calls(['users__getUser', { userId: OLEG }]),
      text(ANSWER),
    ]);
    await app.ask();

    expect(answered(app.model)).toEqual([
      {
        id: 'c1',
        text: 'Карточку пользователя видит сам пользователь или администратор.',
        refused: true,
      },
    ]);
  });

  it('операции вне описания нет ни в tools, ни по имени', async () => {
    const app = await assemble(dir(), [
      calls(['todo__createTask', { title: 'x' }]),
      text(ANSWER),
    ]);
    await app.ask();

    expect(app.model.requests[0]?.tools.map((t) => t.name)).toEqual([
      'todo__listTasks',
      'todo__listAssignedTasks',
      'users__getUser',
      'offer_place',
    ]);
    expect(answered(app.model)).toEqual([
      { id: 'c1', text: 'Такого инструмента нет.', refused: true },
    ]);
  });

  it('свои наборы продукта — вдобавок к операциям', async () => {
    const own: ToolSet<AppUser> = {
      name: 'own',
      open: () => true,
      tools: () => [
        { name: 'faq', description: 'Справка', input: { type: 'object' } },
      ],
      call: async () => ({ text: 'ок' }),
    };
    const app = await assemble(dir(), [text(ANSWER)], [own]);
    await app.ask();
    expect(app.model.requests[0]?.tools.map((t) => t.name)).toContain('faq');
  });

  it('вопрос → чтение → ответ с местом → продолжение → endTalk', async () => {
    const app = await assemble(dir(), [reading, text(ANSWER), text('Ещё')]);
    expect(expectOk(await app.ask())).toEqual({ outcome: 'answered' });
    expect(expectOk(await app.send('agent', 'getAnswer', {}))).toEqual({
      answer: { text: ANSWER, place: 'tasks' },
    });
    await app.ask('дальше', testTrace());
    expect(app.model.requests[2]?.messages).toEqual([
      { role: 'user', text: QUESTION },
      { role: 'agent', text: ANSWER },
      { role: 'user', text: 'дальше' },
    ]);
    expectOk(await app.send('agent', 'endTalk', {}));
    expect(expectOk(await app.send('agent', 'getAnswer', {}))).toEqual({});
  });
});

/**
 * Свой счёт продукта в подключении модели: вопросов человека — не больше
 * `limit`. Новый вопрос — последнее сообщение от человека.
 */
function limited(inner: AgentModel, limit: number): AgentModel {
  const asked = new Map<string, number>();
  return {
    async reply(request, signal) {
      if (request.messages.at(-1)?.role === 'user') {
        const count = (asked.get(request.askedBy) ?? 0) + 1;
        asked.set(request.askedBy, count);
        if (count > limit) {
          return { kind: 'text', text: 'На сегодня хватит.' };
        }
      }
      return inner.reply(request, signal);
    },
  };
}

describe('example-agent: свои пределы продукта', () => {
  const dir = useTempDir('agent-limit-');

  it('продукт сам говорит «на сегодня хватит»', async () => {
    const app = await assemble(
      dir(),
      [calls(['todo__listTasks', {}]), text(ANSWER), text('Олегу')],
      [],
      (model) => limited(model, 1),
    );
    const answer = async (uuid = MARINA) =>
      expectOk(await app.send('agent', 'getAnswer', {}, uuid));

    // Вопрос с вызовом инструмента — два обращения, а в счёте один.
    await app.ask();
    expect(await answer()).toEqual({ answer: { text: ANSWER } });
    expect(expectOk(await app.ask('ещё', testTrace()))).toEqual({
      outcome: 'answered',
    });
    expect(await answer()).toEqual({
      answer: { text: 'На сегодня хватит.' },
    });
    expect(app.model.requests).toHaveLength(2);

    await app.ask('а мне?', testTrace(), OLEG);
    expect(await answer(OLEG)).toEqual({ answer: { text: 'Олегу' } });
  });
});

describe('example-agent: доступ — что куда попадает', () => {
  const dir = useTempDir('agent-access-');

  /** Два вопроса с чтениями: второй несёт историю. */
  async function talked() {
    const app = await assemble(dir(), [
      reading,
      text(ANSWER),
      text('Второй ответ'),
    ]);
    await app.task(TITLE);
    await app.ask();
    await app.ask('дальше', testTrace());
    return app;
  }

  it('модель: вопрос, история, имя, время, ответы с [redacted]; названия и payload нет', async () => {
    const { model } = await talked();
    const seen = JSON.stringify(model.requests);

    expect(AGENT_EXAMPLE_PROMPT).toBe(
      `Ты — помощник по списку задач.\n\n${AGENT_EXAMPLE_RULES}`,
    );
    expect(AGENT_EXAMPLE_RULES).toStartWith('Отвечай по данным приложения');
    expect(model.requests[0]?.system).toStartWith(`${AGENT_EXAMPLE_PROMPT}\n`);
    expect(model.requests[0]?.system).toContain('Спрашивает: Участник.');
    expect(model.requests[0]?.system).toContain('24 декабря 2026 г. в 18:05');
    expect(seen).toContain(QUESTION);
    expect(seen).toContain(ANSWER);
    expect(answered(model)[0]?.text).toContain('"title":"[redacted]"');
    expect(seen).not.toContain(TITLE);
    // Из отказа — только слова: ни имени правила, ни полей payload.
    expect(answered(model)[1]).toEqual({
      id: 'c2',
      text: 'Карточку пользователя видит сам пользователь или администратор.',
      refused: true,
    });
    expect(seen).not.toContain('denyMessage');
  });

  it('лог операций, ask: вопроса и ответа нет', async () => {
    await talked();
    const [first] = await oplog(dir(), 'ask');
    const all = JSON.stringify(await oplog(dir(), 'ask'));

    expect(all).not.toContain(QUESTION);
    expect(all).not.toContain(ANSWER);
    expect(first?.input).toEqual({ text: '[redacted]', fresh: false });
    expect(first?.result).toEqual({
      ok: true,
      output: { outcome: 'answered' },
    });
    expect(first?.writes.map((w) => w.aggregate)).toEqual(['talk']);
    const [talk] = first?.writes ?? [];
    expect(talk?.changes.find((c) => c.path === 'turns')?.to).toEqual([
      {
        question: '[redacted]',
        answer: '[redacted]',
        place: 'tasks',
        at: NOW,
      },
    ]);
  });

  it('лог операций, чтения: вход модели и размер ответа, самого ответа нет', async () => {
    await talked();
    const [tasks] = await oplog(dir(), 'listTasks');
    const read = (await oplog(dir(), 'getUser')).filter(
      (line) => (line.trace as { channel?: unknown }).channel !== undefined,
    );

    expect(tasks?.input).toEqual({});
    expect(tasks?.result).toEqual({ ok: true, size: expect.any(Number) });
    expect(read[0]?.input).toEqual({ userId: OLEG });
    expect(JSON.stringify(await oplog(dir(), 'listTasks'))).not.toContain(
      TITLE,
    );
  });

  it('след чтений — причина и цепочка вопроса, канал agent', async () => {
    await talked();
    const [tasks] = await oplog(dir(), 'listTasks');

    expect(tasks?.trace).toEqual({
      cause: { kind: 'request', requestId: 'r-ask' },
      correlationId: 'r-ask',
      channel: { name: 'agent' },
    });
  });

  it('отсев повторов: в claim отпечаток, в complete — итог', async () => {
    const claim = spyOn(InProcReplayStore.prototype, 'claim');
    const complete = spyOn(InProcReplayStore.prototype, 'complete');
    try {
      const app = await assemble(dir(), [text(ANSWER)]);
      await app.ask();

      expect(claim.mock.calls.map(([, input]) => input)).toEqual([
        expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
      ]);
      expect(complete.mock.calls.map(([, , answer]) => answer)).toEqual([
        { outcome: 'answered' },
      ]);
    } finally {
      claim.mockRestore();
      complete.mockRestore();
    }
  });

  it('лог ошибок: шаг, имя, код; вопроса, ключа и stack нет', async () => {
    const app = await assemble(dir(), [
      () => {
        throw Object.assign(new TypeError(`401 ${KEY}: ${QUESTION}`), {
          code: 'E_AUTH',
        });
      },
    ]);
    await app.ask();
    const logs = JSON.stringify(app.logger.records);

    expect(app.logger.records.filter((l) => l.level === 'warn')).toEqual([
      {
        level: 'warn',
        source: 'ask',
        message: 'Агент не ответил',
        meta: {
          step: 'model',
          correlationId: 'r-ask',
          name: 'TypeError',
          code: 'E_AUTH',
        },
      },
    ]);
    expect(logs).not.toContain(KEY);
    expect(logs).not.toContain(QUESTION);
    expect(logs).not.toContain('stack');
  });

  it.each(['endTalk', 'fresh'])(
    'TalkMemoryRepo после %s — запись без ходов и без текстов',
    async (how) => {
      const found = spyOn(TalkMemoryRepo.prototype, 'findById');
      try {
        const app = await assemble(dir(), [
          text(ANSWER),
          { kind: 'failed', reason: 'x' },
        ]);
        await app.ask();
        if (how === 'endTalk') {
          expectOk(await app.send('agent', 'endTalk', {}));
        } else {
          expectOk(
            await app.send('agent', 'ask', { text: 'заново', fresh: true }),
          );
        }
        const talks = found.mock.contexts[0] as TalkMemoryRepo;
        const talk = await talks.findById(MARINA);

        expect(talk?.turns).toEqual([]);
        expect(JSON.stringify(talk?.view())).not.toContain(QUESTION);
        expect(JSON.stringify(talk?.view())).not.toContain(ANSWER);
      } finally {
        found.mockRestore();
      }
    },
  );
});

describe('example-agent: наборы продукта', () => {
  const dir = useTempDir('agent-sets-example-');

  /** Граф и страницы открыты только Марине; справка — всем. */
  const sets = (): ToolSet<AppUser>[] => {
    const open = (caller: { subject(): AppUser | undefined }) =>
      caller.subject()?.uuid === MARINA;
    return [
      new GraphTools<AppUser>({ graph: AgentExampleGraph, open }),
      new StateTools<AppUser>({ graph: AgentExampleGraph, open }),
      new AgentExampleHelpTools(),
    ];
  };
  const names = (model: ScriptedAgentModel, at = 0) =>
    model.requests[at]?.tools.map((t) => t.name) ?? [];
  const map = [
    'graph_find',
    'graph_show',
    'graph_who_calls',
    'graph_impact',
    'state_index',
    'state_page',
  ];

  it('карта и страницы — только тому, кого пустил open', async () => {
    const app = await assemble(
      dir(),
      [
        calls(['graph_find', { words: 'мои задачи' }]),
        text(ANSWER),
        calls(['graph_find', { words: 'мои задачи' }], ['state_index', {}]),
        text(ANSWER),
      ],
      sets(),
    );
    await app.ask();
    await app.send('agent', 'ask', { text: '?', fresh: false }, OLEG);

    expect(names(app.model)).toEqual(expect.arrayContaining(map));
    expect(answered(app.model)[0]?.text).toContain(
      'example-agent/todo/listTasks',
    );
    for (const tool of map) expect(names(app.model, 2)).not.toContain(tool);
    expect(names(app.model, 2)).toContain('help_topic');
    expect(answered(app.model, 3)).toEqual(
      ['c1', 'c2'].map((id) => ({
        id,
        text: 'Такого инструмента нет.',
        refused: true as const,
      })),
    );
  });

  it('длинный ответ операции идёт модели целиком', async () => {
    const app = await assemble(dir(), [
      calls(['todo__listTasks', {}]),
      text(ANSWER),
    ]);
    const ids: string[] = [];
    // Открытых задач не больше предела, поэтому каждая сразу выполняется.
    for (let i = 0; i < 40; i++) {
      const taskId = await app.task(TITLE);
      expectOk(await app.send('todo', 'completeTask', { taskId }));
      ids.push(taskId);
    }
    await app.ask();

    const whole = answered(app.model)[0]?.text ?? '';
    expect(whole.length).toBeGreaterThan(8000);
    expect(
      (JSON.parse(whole) as { uuid: string }[]).map((t) => t.uuid).sort(),
    ).toEqual(ids.sort());
  });

  it.each([
    [
      'tasks',
      'Задача создаётся открытой, выполняется и раз в сутки уходит в архив.',
    ],
    [
      'assignees',
      'Открытую задачу можно назначить другому активному пользователю; он увидит её среди назначенных.',
    ],
  ])('help_topic: тема %s', async (topic, answer) => {
    const app = await assemble(
      dir(),
      [calls(['help_topic', { topic }]), text(ANSWER)],
      [new AgentExampleHelpTools()],
    );
    await app.ask();
    expect(answered(app.model)).toEqual([{ id: 'c1', text: answer }]);
  });

  it.each([{ topic: 'погода' }, { topic: 'toString' }, {}, null])(
    'help_topic: неверный вход %p',
    async (input) => {
      const app = await assemble(
        dir(),
        [calls(['help_topic', input]), text(ANSWER)],
        [new AgentExampleHelpTools()],
      );
      await app.ask();
      expect(answered(app.model)).toEqual([
        {
          id: 'c1',
          text: 'Такой темы нет. Есть: tasks, assignees.',
          refused: true,
        },
      ]);
    },
  );

  it('набор help объявляет темы списком', () => {
    const help = new AgentExampleHelpTools();
    expect(help.name).toBe('help');
    expect(help.tools()).toEqual([
      {
        name: 'help_topic',
        description: 'Справка о том, как устроен список задач, по теме.',
        input: {
          type: 'object',
          properties: {
            topic: { type: 'string', enum: ['tasks', 'assignees'] },
          },
          required: ['topic'],
        },
      },
    ]);
  });
});
