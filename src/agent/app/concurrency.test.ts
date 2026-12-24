import { describe, expect, it } from 'bun:test';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { ScriptedAgentModel, useTempDir } from '#core/testing/index';
import {
  agentApp,
  calls,
  MARINA,
  operations,
  questionsIn,
  text,
  toolSet,
} from './agent.test-kit';
import type { AgentReply } from './agent-model';

/** Ответ модели, который придёт по команде теста. */
function held() {
  const asked = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<AgentReply>();
  const reply = () => {
    asked.resolve();
    return answer.promise;
  };
  return { reply, asked: asked.promise, give: answer.resolve };
}

describe('ask: одновременно', () => {
  const dir = useTempDir('agent-race-');

  it('два вопроса нового человека — один VERSION_CONFLICT, оба «Вопроса» записаны', async () => {
    const model = new ScriptedAgentModel(text('а'), text('б'));
    const marina = operations(agentApp(dir(), { model }));

    const results = await Promise.all([marina.askRaw('1'), marina.askRaw('2')]);

    expect(results.map((r) => (r.ok ? 'ok' : r.error.code)).sort()).toEqual([
      CoreErrors.VERSION_CONFLICT.code,
      'ok',
    ]);
    expect(await questionsIn(dir())).toHaveLength(2);
  });

  it.each([false, true])(
    'endTalk посреди ответа (fresh: %p) — VERSION_CONFLICT, разговор пуст',
    async (fresh) => {
      const slow = held();
      const model = new ScriptedAgentModel(text('первый'), slow.reply);
      const app = agentApp(dir(), { model });
      const marina = operations(app);
      await marina.ask('1');

      const pending = marina.askRaw('2', fresh);
      await slow.asked;
      await marina.end();
      slow.give(text('поздний'));
      const result = await pending;

      expect(result.ok ? 'ok' : result.error.code).toBe(
        CoreErrors.VERSION_CONFLICT.code,
      );
      expect(await marina.answer()).toEqual({});
      expect((await app.talks.findById(MARINA.uuid))?.turns).toEqual([]);
      expect(await questionsIn(dir())).toHaveLength(2);
    },
  );
});

describe('ask: signal', () => {
  const dir = useTempDir('agent-signal-');

  it('один на вопрос, дошёл до модели и набора, не прерван', async () => {
    const seen: AbortSignal[] = [];
    const reply =
      (value: AgentReply) =>
      (_: unknown, signal: AbortSignal): AgentReply => {
        seen.push(signal);
        return value;
      };
    const { set, seen: called } = toolSet('a', ['list']);
    const model = new ScriptedAgentModel(
      reply(calls('list')),
      reply(text('а')),
      reply(text('б')),
    );
    const marina = operations(agentApp(dir(), { model, sets: [set] }));
    await marina.ask('1');
    await marina.ask('2');

    const [first, second, next] = seen;
    expect(first).toBeInstanceOf(AbortSignal);
    expect(second).toBe(first as AbortSignal);
    expect(called[0]?.signal).toBe(first as AbortSignal);
    expect(next).not.toBe(first as AbortSignal);
    expect(seen.map((signal) => signal.aborted)).toEqual([false, false, false]);
  });
});
