import { describe, expect, it } from 'bun:test';
import { ScriptedAgentModel, testTrace } from '#core/testing/index';
import {
  agentApp,
  calls,
  MARINA,
  OLEG,
  operations,
  text,
  toolSet,
} from './agent.test-kit';

const unknown = { text: 'Такого инструмента нет.', refused: true as const };
const broke = { text: 'Инструмент не ответил.', refused: true as const };
const KEY = 'sk-ant-api03 секретный ключ';

describe('обмен: наборы инструментов', () => {
  it('закрытый набор: его нет в tools, вызов не доходит', async () => {
    const closed = toolSet('b', ['secret'], {
      open: async (caller) => caller.subject()?.uuid === OLEG.uuid,
    });
    const model = new ScriptedAgentModel(calls('secret', 'nope'), text('ok'));
    const app = agentApp({
      model,
      sets: [toolSet('a', ['list']).set, closed.set],
    });
    await operations(app, MARINA).ask('?');

    expect(model.requests[0]?.tools.map((t) => t.name)).not.toContain('secret');
    expect(closed.seen).toEqual([]);
    expect(model.requests[1]?.messages.at(-1)).toEqual({
      role: 'tools',
      results: [
        { id: 'c1', ...unknown },
        { id: 'c2', ...unknown },
      ],
    });
  });

  it('open зовётся раз на вопрос', async () => {
    let opened = 0;
    const { set } = toolSet('a', ['list'], {
      open: () => {
        opened++;
        return true;
      },
    });
    const model = new ScriptedAgentModel(
      calls('list'),
      calls('list'),
      text('ok'),
    );
    await operations(agentApp({ model, sets: [set] })).ask('?');
    expect(opened).toBe(1);
  });

  it('open бросил — набор закрыт, строка в лог без текста', async () => {
    const bad = toolSet('bad', ['secret'], {
      open: () => {
        throw new TypeError(KEY);
      },
    });
    const model = new ScriptedAgentModel(calls('secret'), text('ok'));
    const app = agentApp({
      model,
      sets: [bad.set, toolSet('a', ['list']).set],
    });
    const trace = testTrace('r-open');
    expect(await operations(app).ask('?', false, trace)).toEqual({
      outcome: 'answered',
    });

    expect(model.requests[0]?.tools.map((t) => t.name)).toEqual([
      'list',
      'offer_place',
    ]);
    expect(bad.seen).toEqual([]);
    expect(app.logs.filter((l) => l.level === 'error')).toEqual([
      {
        level: 'error',
        source: 'ask',
        message: 'Набор инструментов не сработал',
        meta: {
          set: 'bad',
          step: 'open',
          correlationId: 'r-open',
          name: 'TypeError',
        },
      },
    ]);
  });

  it('call бросил — отказ модели, обмен идёт дальше, лог без ключа', async () => {
    const error = Object.assign(new Error(`сбой ${KEY}`), {
      name: KEY,
      code: 'ECONNRESET',
    });
    const { set } = toolSet('a', ['boom', 'list'], {
      call: async ({ tool }) => {
        if (tool === 'boom') throw error;
        return { text: 'ок' };
      },
    });
    const model = new ScriptedAgentModel(calls('boom', 'list'), text('ok'));
    const app = agentApp({ model, sets: [set] });
    const trace = testTrace('r-call');
    expect(await operations(app).ask('?', false, trace)).toEqual({
      outcome: 'answered',
    });

    expect(model.requests[1]?.messages.at(-1)).toEqual({
      role: 'tools',
      results: [
        { id: 'c1', ...broke },
        { id: 'c2', text: 'ок' },
      ],
    });
    expect(app.logs.filter((l) => l.level === 'error')).toEqual([
      {
        level: 'error',
        source: 'ask',
        message: 'Набор инструментов не сработал',
        meta: {
          set: 'a',
          step: 'call',
          correlationId: 'r-call',
          name: '[скрыто]',
          code: 'ECONNRESET',
        },
      },
    ]);
    expect(JSON.stringify(app.logs)).not.toContain('sk-ant');
  });

  it.each<[unknown, boolean]>([
    [true, true],
    [false, false],
    [{ ok: false }, false],
    [{}, false],
    ['false', false],
    ['true', false],
    [1, false],
  ])('open ответил %p — набор открыт: %p', async (said, opened) => {
    const { set } = toolSet('a', ['list'], { open: () => said as boolean });
    const model = new ScriptedAgentModel(text('ok'));
    await operations(agentApp({ model, sets: [set] })).ask('?');
    expect(model.requests[0]?.tools.some((t) => t.name === 'list')).toBe(
      opened,
    );
  });
});
