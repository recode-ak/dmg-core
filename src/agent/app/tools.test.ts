import { describe, expect, it } from 'bun:test';
import { ScriptedAgentModel, testTrace, useTempDir } from '#core/testing/index';
import {
  agentApp,
  calls,
  MARINA,
  operations,
  questionsIn,
  text,
  toolSet,
} from './agent.test-kit';
import type { AgentMessage, AgentRequest } from './agent-model';

const results = (model: ScriptedAgentModel, at = 1): AgentMessage | undefined =>
  model.requests[at]?.messages.at(-1);

describe('обмен: вызовы инструментов', () => {
  const dir = useTempDir('agent-tools-');

  it('вызов → ответ → текст; carry возвращается', async () => {
    const carry = { thinking: 'x' };
    let echoed: unknown;
    const model = new ScriptedAgentModel(
      { ...calls('list'), carry } as ReturnType<typeof calls>,
      (request: AgentRequest) => {
        const sent = request.messages.at(-2);
        echoed = sent && 'carry' in sent ? sent.carry : undefined;
        return { kind: 'text', text: 'готово', cost: 2 };
      },
    );
    const { set, seen } = toolSet('a', ['list']);
    const marina = operations(agentApp(dir(), { model, sets: [set] }));

    const trace = testTrace('r-ask');
    expect(await marina.ask('?', false, trace)).toEqual({
      outcome: 'answered',
    });

    expect(model.requests[0]?.tools.map((t) => t.name)).toEqual([
      'list',
      'read_more',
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
    expect(await questionsIn(dir())).toEqual([
      expect.objectContaining({ outcome: 'answered', cost: 3 }),
    ]);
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
    await operations(agentApp(dir(), { model, sets: [set], asker })).ask('?');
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
    await operations(agentApp(dir(), { model, sets: [set] })).ask('?');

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
    await operations(agentApp(dir(), { model, sets: [set] })).ask('?');
    expect(results(model)).toEqual({
      role: 'tools',
      results: [{ id: 'c1', text: 'Нельзя', refused: true }],
    });
  });

  it('девятый и дальше вызов обращения не исполняется', async () => {
    const { set, seen } = toolSet('a', ['list']);
    const ten = Array<string>(10).fill('list');
    const model = new ScriptedAgentModel(calls(...ten), text('ok'));
    await operations(agentApp(dir(), { model, sets: [set] })).ask('?');

    expect(seen).toHaveLength(8);
    const sent = results(model);
    const extra = {
      text: 'Не больше 8 вызовов за одно обращение: повтори этот следующим.',
      refused: true as const,
    };
    expect(sent?.role === 'tools' && sent.results.slice(7)).toEqual([
      { id: 'c8', text: 'итог list' },
      { id: 'c9', ...extra },
      { id: 'c10', ...extra },
    ]);
  });

  it('на восьмом обращении текст — ответ', async () => {
    const seven = Array.from({ length: 7 }, () => calls('list'));
    const model = new ScriptedAgentModel(...seven, text('ok'));
    const { set } = toolSet('a', ['list']);
    const marina = operations(agentApp(dir(), { model, sets: [set] }));
    expect(await marina.ask('?')).toEqual({ outcome: 'answered' });
    expect(model.requests).toHaveLength(8);
  });

  it('на восьмом обращении снова вызовы — неудача, девятого нет', async () => {
    const eight = Array.from({ length: 8 }, () => calls('list'));
    const model = new ScriptedAgentModel(...eight, text('поздно'));
    const { set, seen } = toolSet('a', ['list']);
    const marina = operations(agentApp(dir(), { model, sets: [set] }));
    expect(await marina.ask('?')).toEqual({ outcome: 'failed' });
    expect(model.requests).toHaveLength(8);
    expect(seen).toHaveLength(7);
    expect(await questionsIn(dir())).toEqual([
      expect.objectContaining({ outcome: 'failed', cost: 8 }),
    ]);
  });
});
