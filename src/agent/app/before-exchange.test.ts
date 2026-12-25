import { describe, expect, it } from 'bun:test';
import { UserCaller } from '#core/kernel/caller/caller';
import { ScriptedAgentModel, testTrace, testUuid } from '#core/testing/index';
import {
  type AgentApp,
  agentApp,
  operations,
  type Person,
  text,
} from './agent.test-kit';

const UPPER: Person = { uuid: testUuid(1, 'abcdefab').toUpperCase() };
const BAD: Person = { uuid: 'не-uuid' };

const send = (app: AgentApp, person: Person, uc: string, input: object) =>
  app.api.dispatchByName(
    'agent',
    { uc, input },
    new UserCaller(person),
    testTrace(),
  );

const INTERNAL = { ok: false, error: { code: 'SERVER_INTERNAL' } };

describe('ask: до обмена', () => {
  it.each([
    ['ask', { text: '?', fresh: false }],
    ['getAnswer', {}],
    ['endTalk', {}],
  ])('негодный uuid спросившего: %s — SERVER_INTERNAL', async (uc, input) => {
    const model = new ScriptedAgentModel(text('а'));
    const app = agentApp({ model });
    expect(await send(app, BAD, uc, input)).toMatchObject(INTERNAL);
    expect(model.requests).toHaveLength(0);
    expect(await app.talks.findById(BAD.uuid)).toBeUndefined();
  });

  it('uuid заглавными: ответ виден и история держится', async () => {
    const model = new ScriptedAgentModel(text('а'), text('б'));
    const app = agentApp({ model });
    const person = operations(app, UPPER);
    await person.ask('1');
    expect(await person.answer()).toEqual({ answer: { text: 'а' } });
    await person.ask('2');
    expect(model.requests[1]?.messages).toHaveLength(3);
    await person.end();
    expect(await person.answer()).toEqual({});
    const stored = await app.talks.findById(UPPER.uuid.toLowerCase());
    expect(stored?.turns).toEqual([]);
  });
});
