import { describe, expect, it } from 'bun:test';
import { UserCaller } from '#core/kernel/caller/caller';
import {
  ScriptedAgentModel,
  testTrace,
  testUuid,
  useTempDir,
} from '#core/testing/index';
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
  const dir = useTempDir('agent-before-');

  it('битый файл «Вопросов» — SERVER_INTERNAL, модель не звана, файл цел', async () => {
    const broken = '[{"uuid":"мусор"}]';
    await Bun.write(dir().file('questions.json'), broken);
    const model = new ScriptedAgentModel(text('а'));
    const app = agentApp(dir(), { model });
    expect(await operations(app).askRaw('?')).toMatchObject(INTERNAL);
    expect(model.requests).toHaveLength(0);
    expect(await Bun.file(dir().file('questions.json')).text()).toBe(broken);
  });

  it.each([
    ['ask', { text: '?', fresh: false }],
    ['getAnswer', {}],
    ['endTalk', {}],
  ])('негодный uuid спросившего: %s — SERVER_INTERNAL', async (uc, input) => {
    const model = new ScriptedAgentModel(text('а'));
    const app = agentApp(dir(), { model });
    expect(await send(app, BAD, uc, input)).toMatchObject(INTERNAL);
    expect(model.requests).toHaveLength(0);
    expect(await app.talks.findById(BAD.uuid)).toBeUndefined();
  });

  it('uuid заглавными: ответ виден, история и предел суток держатся', async () => {
    const model = new ScriptedAgentModel(text('а'), text('б'), text('в'));
    const app = agentApp(dir(), {
      model,
      limits: { perMonth: 100, timeZone: 'Asia/Almaty', perDay: 2 },
    });
    const person = operations(app, UPPER);
    await person.ask('1');
    expect(await person.answer()).toEqual({ answer: { text: 'а' } });
    await person.ask('2');
    expect(model.requests[1]?.messages).toHaveLength(3);
    expect(await person.ask('3')).toEqual({ outcome: 'dayLimit' });
    await person.end();
    expect(await person.answer()).toEqual({});
    const stored = await app.talks.findById(UPPER.uuid.toLowerCase());
    expect(stored?.turns).toEqual([]);
  });

  it('uuid заглавными: предел суток держится и после перезапуска', async () => {
    const start = () =>
      agentApp(dir(), {
        model: new ScriptedAgentModel(text('а')),
        limits: { perMonth: 100, timeZone: 'Asia/Almaty', perDay: 1 },
      });
    await operations(start(), UPPER).ask('1');
    expect(await operations(start(), UPPER).ask('2')).toEqual({
      outcome: 'dayLimit',
    });
  });
});
