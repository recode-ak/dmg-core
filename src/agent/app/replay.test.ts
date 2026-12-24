import { describe, expect, it } from 'bun:test';
import { UserCaller } from '#core/kernel/caller/caller';
import {
  expectErr,
  ScriptedAgentModel,
  testTrace,
  useTempDir,
} from '#core/testing/index';
import { agentApp, MARINA, text } from './agent.test-kit';

describe('ask: отсев повторов', () => {
  const dir = useTempDir('agent-replay-');

  it('тот же вопрос — сохранённый ответ без модели; другой — конфликт', async () => {
    const model = new ScriptedAgentModel(text('а'));
    const { api } = agentApp(dir(), { model });
    const trace = testTrace('r-ask');
    const ask = (question: string) =>
      api.dispatchByName(
        'agent',
        { uc: 'ask', input: { text: question, fresh: false } as never },
        new UserCaller(MARINA),
        trace,
      );

    await ask('вопрос');
    expect(await ask('вопрос')).toMatchObject({ ok: true });
    expect(model.requests).toHaveLength(1);
    expect(
      expectErr(await ask('иной'), 'REQUEST_CONFLICT').payload,
    ).toMatchObject({ reason: 'input' });
  });
});
