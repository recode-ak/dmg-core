import { describe, expect, it } from 'bun:test';
import { ScriptedAgentModel, testTrace } from '#core/testing/index';
import {
  agentApp,
  calls,
  MARINA,
  operations,
  text,
  toolSet,
} from './agent.test-kit';
import type { AgentMessage, AgentRequest } from './agent-model';
import type { ToolResult } from './tool-set';

const results = (model: ScriptedAgentModel, at = 1): AgentMessage | undefined =>
  model.requests[at]?.messages.at(-1);

describe('обмен: вызовы инструментов', () => {
  it('вызов → ответ → текст; carry возвращается', async () => {
    const carry = { thinking: 'x' };
    let echoed: unknown;
    const model = new ScriptedAgentModel(
      { ...calls('list'), carry } as ReturnType<typeof calls>,
      (request: AgentRequest) => {
        const sent = request.messages.at(-2);
        echoed = sent && 'carry' in sent ? sent.carry : undefined;
        return { kind: 'text', text: 'готово' };
      },
    );
    const { set, seen } = toolSet('a', ['list']);
    const marina = operations(agentApp({ model, sets: [set] }));

    const trace = testTrace('r-ask');
    expect(await marina.ask('?', false, trace)).toEqual({
      outcome: 'answered',
    });

    expect(model.requests[0]?.tools.map((t) => t.name)).toEqual([
      'list',
      'offer_place',
    ]);
    expect(model.requests[1]?.messages).toEqual([
      { role: 'user', text: '?' },
      {
        role: 'agent',
        calls: [{ id: 'c1', tool: 'list', input: { n: 0 } }],
        carry,
      },
      { role: 'tools', results: [{ id: 'c1', text: 'итог list' }] },
    ]);
    expect(echoed).toBe(carry);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ tool: 'list', input: { n: 0 } });
    expect(seen[0]?.caller.subject()).toEqual(MARINA);
    expect(seen[0]?.trace.toJSON()).toEqual({
      ...trace.toJSON(),
      channel: { name: 'agent' },
    });
  });

  it('пояс вызова — из ответа asker', async () => {
    const { set, seen } = toolSet('a', ['list']);
    const model = new ScriptedAgentModel(calls('list'), text('Всё.'));
    const asker = () => ({ timeZone: 'Europe/Moscow' });
    await operations(agentApp({ model, sets: [set], asker })).ask('?');
    expect(seen[0]?.timeZone).toBe('Europe/Moscow');
  });

  it('вызовы идут разом, ответы — в порядке вызовов', async () => {
    const second = Promise.withResolvers<void>();
    const done: string[] = [];
    const { set } = toolSet('a', ['slow', 'fast'], {
      call: async ({ tool }) => {
        if (tool === 'slow') await second.promise;
        done.push(tool);
        if (tool === 'fast') second.resolve();
        return { text: tool };
      },
    });
    const model = new ScriptedAgentModel(calls('slow', 'fast'), text('ok'));
    await operations(agentApp({ model, sets: [set] })).ask('?');

    expect(done).toEqual(['fast', 'slow']);
    expect(results(model)).toEqual({
      role: 'tools',
      results: [
        { id: 'c1', text: 'slow' },
        { id: 'c2', text: 'fast' },
      ],
    });
  });

  it('отказ набора идёт модели с refused', async () => {
    const { set } = toolSet('a', ['list'], {
      call: async () => ({ text: 'Нельзя', refused: true }),
    });
    const model = new ScriptedAgentModel(calls('list'), text('ok'));
    await operations(agentApp({ model, sets: [set] })).ask('?');
    expect(results(model)).toEqual({
      role: 'tools',
      results: [{ id: 'c1', text: 'Нельзя', refused: true }],
    });
  });

  it('все вызовы обращения исполняются, сколько бы их ни было', async () => {
    const { set, seen } = toolSet('a', ['list']);
    const ten = Array<string>(10).fill('list');
    const model = new ScriptedAgentModel(calls(...ten), text('ok'));
    await operations(agentApp({ model, sets: [set] })).ask('?');

    expect(seen).toHaveLength(10);
    const sent = results(model);
    expect(sent?.role === 'tools' && sent.results.at(-1)).toEqual({
      id: 'c10',
      text: 'итог list',
    });
  });

  it('limits.requests задаёт число обращений', async () => {
    const model = new ScriptedAgentModel(
      calls('list'),
      calls('list'),
      text('поздно'),
    );
    const { set, seen } = toolSet('a', ['list']);
    const marina = operations(
      agentApp({ model, sets: [set], limits: { requests: 2 } }),
    );
    expect(await marina.ask('?')).toEqual({ outcome: 'failed' });
    expect(model.requests).toHaveLength(2);
    expect(seen).toHaveLength(1);
  });

  it('длинный ответ инструмента идёт модели целиком', async () => {
    const long = 'я'.repeat(200_000);
    const { set } = toolSet('a', ['list'], {
      call: async () => ({ text: long }),
    });
    const model = new ScriptedAgentModel(calls('list'), text('ok'));
    await operations(agentApp({ model, sets: [set] })).ask('?');
    expect(results(model)).toEqual({
      role: 'tools',
      results: [{ id: 'c1', text: long }],
    });
  });

  it('на восьмом обращении текст — ответ', async () => {
    const seven = Array.from({ length: 7 }, () => calls('list'));
    const model = new ScriptedAgentModel(...seven, text('ok'));
    const { set } = toolSet('a', ['list']);
    const marina = operations(agentApp({ model, sets: [set] }));
    expect(await marina.ask('?')).toEqual({ outcome: 'answered' });
    expect(model.requests).toHaveLength(8);
  });

  it('на восьмом обращении снова вызовы — неудача, девятого нет', async () => {
    const eight = Array.from({ length: 8 }, () => calls('list'));
    const model = new ScriptedAgentModel(...eight, text('поздно'));
    const { set, seen } = toolSet('a', ['list']);
    const marina = operations(agentApp({ model, sets: [set] }));
    expect(await marina.ask('?')).toEqual({ outcome: 'failed' });
    expect(model.requests).toHaveLength(8);
    expect(seen).toHaveLength(7);
  });

  it.each<[string, unknown]>([
    ['пустой объект', {}],
    ['text не строка', { text: 5 }],
    ['строка вместо ответа', 'ок'],
    ['ничего', undefined],
  ])(
    'ответ набора без текста: %s — «Инструмент не ответил»',
    async (_, out) => {
      const { set } = toolSet('a', ['list'], {
        call: async () => out as ToolResult,
      });
      const model = new ScriptedAgentModel(calls('list'), text('ok'));
      const app = agentApp({ model, sets: [set] });

      expect(await operations(app).ask('?')).toEqual({ outcome: 'answered' });
      expect(results(model)).toEqual({
        role: 'tools',
        results: [{ id: 'c1', text: 'Инструмент не ответил.', refused: true }],
      });
      expect(app.logs.filter((l) => l.level === 'error')).toEqual([
        expect.objectContaining({
          message: 'Набор инструментов не сработал',
          meta: expect.objectContaining({ set: 'a', step: 'call' }),
        }),
      ]);
    },
  );
});
