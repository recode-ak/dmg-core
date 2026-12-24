import { describe, expect, it } from 'bun:test';
import {
  expectOk,
  ScriptedAgentModel,
  type ScriptedReply,
  testTrace,
  useTempDir,
} from '#core/testing/index';
import { AgentModuleDef } from '../agent.module';
import {
  type AgentApp,
  agentApp,
  MARINA,
  NOW,
  OLEG,
  operations,
  text,
} from './agent.test-kit';
import type { AgentLimits } from './create-agent-module';

const DAY = 86_400_000;
const FORGOTTEN =
  'Прежних сообщений разговора у тебя нет. Опирается вопрос на них — скажи, что прежний разговор уже забыт, и переспроси.';

const answer: ScriptedReply = text('да');
const failure: ScriptedReply = { kind: 'failed', reason: 'x' };

const forget = async (app: AgentApp) =>
  expectOk(
    await app.api.runJob(AgentModuleDef, AgentModuleDef.jobs[0], testTrace()),
  );

const turnsOf = async (app: AgentApp, uuid = MARINA.uuid) =>
  (await app.talks.findById(uuid))?.turns.length;

describe('забывание разговора', () => {
  const dir = useTempDir('agent-forget-');

  it('через сутки без задания: getAnswer пуст и сам не пишет', async () => {
    const app = agentApp(dir(), { model: new ScriptedAgentModel(answer) });
    const marina = operations(app);
    await marina.ask('1');
    app.setNow(NOW + DAY - 1);
    expect(await marina.answer()).toEqual({ answer: { text: 'да' } });
    app.setNow(NOW + DAY);
    expect(await marina.answer()).toEqual({});
    expect(await turnsOf(app)).toBe(1);
  });

  it('через сутки без задания ask не несёт прежнего и стирает его', async () => {
    const model = new ScriptedAgentModel(answer, failure);
    const app = agentApp(dir(), { model });
    const marina = operations(app);
    await marina.ask('1');
    app.setNow(NOW + DAY);
    await marina.ask('2');
    expect(model.requests[1]?.messages).toEqual([{ role: 'user', text: '2' }]);
    // Неудача: хода не добавлено, а прежнее стёрто.
    expect(await turnsOf(app)).toBe(0);
  });

  it('задание стирает старый, свежий цел; второй прогон пуст, запись осталась', async () => {
    const model = new ScriptedAgentModel(answer, answer);
    const app = agentApp(dir(), { model });
    await operations(app).ask('1');
    app.setNow(NOW + 1);
    await operations(app, OLEG).ask('2');
    app.setNow(NOW + DAY);

    expect(await forget(app)).toEqual({ processed: 1, failed: 0 });
    expect(await turnsOf(app)).toBe(0);
    expect(await turnsOf(app, OLEG.uuid)).toBe(1);
    expect(await forget(app)).toEqual({ processed: 0, failed: 0 });
  });

  const refusals: [string, Partial<AgentLimits>, readonly ScriptedReply[]][] = [
    ['dayLimit', { perDay: 1 }, [answer]],
    ['monthLimit', { perMonth: 1 }, [answer]],
    ['paused', {}, [answer, failure, failure, failure]],
  ];

  /** Разговор из одного хода и предел, отказывающий дальше. */
  async function refusing(
    over: Partial<AgentLimits>,
    replies: readonly ScriptedReply[],
  ) {
    const model = new ScriptedAgentModel(...replies);
    const limits = { perMonth: 100, timeZone: 'Asia/Almaty', ...over };
    const app = agentApp(dir(), { model, limits });
    const marina = operations(app);
    // Часы идут: «три последних» различимы по времени.
    for (let n = 0; n < replies.length; n++) {
      app.setNow(NOW + n);
      await marina.ask(`${n}`);
    }
    return { app, marina };
  }

  it.each(refusals)('%s: с fresh стёрт', async (outcome, over, replies) => {
    const { app, marina } = await refusing(over, replies);
    expect(await marina.ask('ещё', true)).toMatchObject({ outcome });
    expect(await turnsOf(app)).toBe(0);
  });

  it.each(refusals)(
    '%s: без fresh свежий разговор цел',
    async (outcome, over, replies) => {
      const { app, marina } = await refusing(over, replies);
      expect(await marina.ask('ещё')).toMatchObject({ outcome });
      expect(await turnsOf(app)).toBe(1);
    },
  );

  it('отказ с fresh у того, у кого разговора нет, — тот же отказ, разговор не заводится', async () => {
    const { app } = await refusing({ perMonth: 1 }, [answer]);
    expect(await operations(app, OLEG).ask('?', true)).toMatchObject({
      outcome: 'monthLimit',
    });
    expect(await turnsOf(app, OLEG.uuid)).toBeUndefined();
  });

  it('отказ по пределу месяца стирает протухший разговор', async () => {
    const { app, marina } = await refusing({ perMonth: 1 }, [answer]);
    app.setNow(NOW + DAY);
    expect(await marina.ask('ещё')).toMatchObject({ outcome: 'monthLimit' });
    expect(await turnsOf(app)).toBe(0);
  });

  it('модель знает, что разговора нет: после суток есть, при fresh и живой истории — нет', async () => {
    const model = new ScriptedAgentModel(answer, answer, answer, answer);
    const app = agentApp(dir(), { model });
    const marina = operations(app);
    await marina.ask('1');
    await marina.ask('2');
    app.setNow(NOW + DAY);
    await marina.ask('3');
    await marina.ask('4', true);
    const lastLines = model.requests.map((r) => r.system.split('\n').at(-1));
    expect(lastLines[1]).not.toBe(FORGOTTEN);
    expect(lastLines[2]).toBe(FORGOTTEN);
    expect(lastLines[3]).not.toBe(FORGOTTEN);
    // Первый в жизни вопрос: прежних сообщений тоже нет.
    expect(lastLines[0]).toBe(FORGOTTEN);
  });
});
