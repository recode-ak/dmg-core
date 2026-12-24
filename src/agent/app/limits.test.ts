import { describe, expect, it } from 'bun:test';
import {
  expectOk,
  ScriptedAgentModel,
  type ScriptedReply,
  testUuid,
  useTempDir,
} from '#core/testing/index';
import { QuestionAr } from '../question/question.ar';
import {
  agentApp,
  MARINA,
  NOW,
  OLEG,
  operations,
  type Person,
  questionsIn,
  text,
} from './agent.test-kit';
import type { AgentLimits } from './create-agent-module';

const ZONE = 'Asia/Almaty';
/** Полночь в Алматы после `NOW` — 25 декабря, 00:00. */
const MIDNIGHT = Date.parse('2026-12-24T19:00:00Z');

const limits = (over: Partial<AgentLimits> = {}): AgentLimits => ({
  perMonth: 100,
  timeZone: ZONE,
  ...over,
});

const answer: ScriptedReply = text('да');
const failure: ScriptedReply = { kind: 'failed', reason: 'x', cost: 1 };

describe('ask: предел суток', () => {
  const dir = useTempDir('agent-day-');

  it('сверх предела отказ: модель не звана, «Вопроса» нет; неудачи не в счёт', async () => {
    const model = new ScriptedAgentModel(answer, failure, answer, answer);
    const app = agentApp(dir(), { model, limits: limits({ perDay: 2 }) });
    const marina = operations(app);
    expect(await marina.ask('1')).toEqual({ outcome: 'answered' });
    expect(await marina.ask('2')).toEqual({ outcome: 'failed' });
    expect(await marina.ask('3')).toEqual({ outcome: 'answered' });

    expect(await marina.ask('4')).toEqual({ outcome: 'dayLimit' });
    expect(model.requests).toHaveLength(3);
    expect(await questionsIn(dir())).toHaveLength(3);
    expect(await marina.answer()).toEqual({ answer: { text: 'да' } });

    expect(await operations(app, OLEG).ask('а мне?')).toEqual({
      outcome: 'answered',
    });
  });

  it('за миллисекунду до полуночи — отказ, в полночь — ответ', async () => {
    const model = new ScriptedAgentModel(answer, answer);
    const app = agentApp(dir(), { model, limits: limits({ perDay: 1 }) });
    const marina = operations(app);
    await marina.ask('1');
    app.setNow(MIDNIGHT - 1);
    expect(await marina.ask('2')).toEqual({ outcome: 'dayLimit' });
    app.setNow(MIDNIGHT);
    expect(await marina.ask('3')).toEqual({ outcome: 'answered' });
    // Заданный ровно в полночь — уже новые сутки.
    expect(await marina.ask('4')).toEqual({ outcome: 'dayLimit' });
  });

  it('без perDay отказан двадцать первый вопрос за сутки', async () => {
    const model = new ScriptedAgentModel();
    const marina = operations(agentApp(dir(), { model }));
    for (let n = 1; n <= 20; n++) {
      model.push(answer);
      expect(await marina.ask(`${n}`)).toEqual({ outcome: 'answered' });
    }
    expect(await marina.ask('21')).toEqual({ outcome: 'dayLimit' });
  });
});

/** Первое января 2027 г., 00:00 в Алматы. */
const NEXT_MONTH = Date.parse('2026-12-31T19:00:00Z');
const VERA: Person = { uuid: testUuid(3) };

describe('ask: предел месяца', () => {
  const dir = useTempDir('agent-month-');

  it('считаются все вопросы всех, и неудача без цены; до первого числа — отказ', async () => {
    const model = new ScriptedAgentModel(
      answer,
      { kind: 'failed', reason: 'x' },
      answer,
    );
    const app = agentApp(dir(), { model, limits: limits({ perMonth: 2 }) });
    await operations(app).ask('1');
    await operations(app, OLEG).ask('2');

    const vera = operations(app, VERA);
    const refused = { outcome: 'monthLimit', until: NEXT_MONTH };
    expect(await vera.ask('3')).toEqual(refused);
    app.setNow(NEXT_MONTH - 1);
    expect(await vera.ask('4')).toEqual(refused);
    expect(model.requests).toHaveLength(2);
    expect(await questionsIn(dir())).toHaveLength(2);

    app.setNow(NEXT_MONTH);
    expect(await vera.ask('5')).toEqual({ outcome: 'answered' });
  });

  it('заданный ровно в начале месяца идёт в счёт, пока на него отвечают', async () => {
    const gate = Promise.withResolvers<void>();
    const slow: ScriptedReply = () =>
      gate.promise.then(() => text('да') as never);
    const model = new ScriptedAgentModel(slow, answer);
    const app = agentApp(dir(), { model, limits: limits({ perMonth: 1 }) });
    app.setNow(NEXT_MONTH);
    const first = operations(app).ask('1');
    await Bun.sleep(20);
    expect(await operations(app, OLEG).ask('2')).toMatchObject({
      outcome: 'monthLimit',
    });
    gate.resolve();
    await first;
  });

  it('кончились и месяц, и сутки — monthLimit', async () => {
    const model = new ScriptedAgentModel(answer);
    const marina = operations(
      agentApp(dir(), { model, limits: limits({ perMonth: 1, perDay: 1 }) }),
    );
    await marina.ask('1');
    expect(await marina.ask('2')).toEqual({
      outcome: 'monthLimit',
      until: NEXT_MONTH,
    });
  });
});

const HOUR = 3_600_000;

describe('ask: перерыв после трёх неудач подряд', () => {
  const dir = useTempDir('agent-pause-');

  const paused = (until: number) => ({ outcome: 'paused', until });

  /** Приложение, чья модель отвечает тем, что дали вопросу. */
  function scripted(over: Partial<AgentLimits> = {}) {
    const model = new ScriptedAgentModel();
    const app = agentApp(dir(), { model, limits: limits(over) });
    const ask = (reply: ScriptedReply, person = MARINA) => {
      model.push(reply);
      return operations(app, person).ask('?');
    };
    return { model, app, ask };
  }

  it('третья неудача отдаёт paused с until, в «Вопросе» — failed', async () => {
    const { ask } = scripted();
    expect(await ask(failure)).toEqual({ outcome: 'failed' });
    expect(await ask(failure)).toEqual({ outcome: 'failed' });
    expect(await ask(failure)).toEqual(paused(NOW + HOUR));
    const rows = await questionsIn(dir());
    expect(rows).toHaveLength(3);
    expect(rows[2]).toMatchObject({ outcome: 'failed' });
  });

  it('пока идёт перерыв — paused с again, модель не звана, «Вопроса» нет', async () => {
    const { ask, app, model } = scripted();
    for (let n = 0; n < 3; n++) await ask(failure);
    app.setNow(NOW + HOUR - 1);
    expect(await operations(app).ask('?')).toEqual({
      ...paused(NOW + HOUR),
      again: true,
    });
    expect(model.requests).toHaveLength(3);
    expect(await questionsIn(dir())).toHaveLength(3);
  });

  it('в until снова неудача — новый перерыв без again', async () => {
    const { ask, app } = scripted();
    for (let n = 0; n < 3; n++) await ask(failure);
    app.setNow(NOW + HOUR);
    expect(await ask(failure)).toEqual(paused(NOW + 2 * HOUR));
  });

  it('ответ обрывает счёт', async () => {
    const { ask, app } = scripted();
    for (let n = 0; n < 3; n++) await ask(failure);
    app.setNow(NOW + HOUR);
    expect(await ask(answer)).toEqual({ outcome: 'answered' });
    for (let n = 0; n < 2; n++) {
      expect(await ask(failure)).toEqual({ outcome: 'failed' });
    }
  });

  it('две неудачи, ответ, неудача — failed', async () => {
    const { ask, app } = scripted();
    const replies = [failure, failure, answer, failure];
    const got: unknown[] = [];
    for (const [n, reply] of replies.entries()) {
      app.setNow(NOW + n);
      got.push(await ask(reply));
    }
    expect(got.at(-1)).toEqual({ outcome: 'failed' });
  });

  it('чужие неудачи не считаются, и чужой перерыв не держит', async () => {
    const { ask } = scripted();
    await ask(failure, OLEG);
    await ask(failure, OLEG);
    expect(await ask(failure)).toEqual({ outcome: 'failed' });
    expect(await ask(failure, OLEG)).toEqual(paused(NOW + HOUR));
    expect(await ask(answer)).toEqual({ outcome: 'answered' });
  });

  it('первая из трёх старше суток — failed', async () => {
    const { ask, app } = scripted();
    await ask(failure);
    app.setNow(NOW + HOUR);
    await ask(failure);
    app.setNow(NOW + 24 * HOUR + 1);
    expect(await ask(failure)).toEqual({ outcome: 'failed' });
  });

  it('первой из трёх ровно сутки — перерыв', async () => {
    const { ask, app } = scripted();
    await ask(failure);
    await ask(failure);
    app.setNow(NOW + 24 * HOUR);
    expect(await ask(failure)).toEqual(paused(NOW + 25 * HOUR));
  });

  it('перерыв держится через начало месяца', async () => {
    const { ask, app } = scripted();
    app.setNow(NEXT_MONTH - 60_000);
    for (let n = 0; n < 3; n++) await ask(failure);
    app.setNow(NEXT_MONTH + 1);
    expect(await operations(app).ask('?')).toEqual({
      ...paused(NEXT_MONTH - 60_000 + HOUR),
      again: true,
    });
  });

  it('кончились сутки и идёт перерыв — dayLimit', async () => {
    const { ask, app } = scripted();
    for (let n = 0; n < 3; n++) await ask(failure);
    // Тот же файл «Вопросов», предел суток — уже выбранный ответом.
    const tight = scripted({ perDay: 1 });
    await tight.app.questions.save(
      expectOk(
        QuestionAr.create(
          { uuid: testUuid(99), askedBy: MARINA.uuid, outcome: 'answered' },
          NOW - 1,
        ),
      ),
    );
    expect(await tight.ask(answer)).toEqual({ outcome: 'dayLimit' });
    expect(await operations(app).ask('?')).toMatchObject({
      outcome: 'paused',
    });
  });
});

describe('ask: вопросы разом', () => {
  const dir = useTempDir('agent-burst-');

  /** Модель отвечает, только когда тест отпустит. */
  function held() {
    const gate = Promise.withResolvers<void>();
    const reply: ScriptedReply = () =>
      gate.promise.then(() => text('да') as never);
    return { reply, release: () => gate.resolve() };
  }

  it('предел суток 1, три вопроса: один ответ, два dayLimit, одно обращение', async () => {
    const model = new ScriptedAgentModel(answer, answer, answer);
    const app = agentApp(dir(), { model, limits: limits({ perDay: 1 }) });
    const marina = operations(app);
    const got = await Promise.all([1, 2, 3].map((n) => marina.ask(`${n}`)));
    expect(got.map((r) => (r as { outcome: string }).outcome).sort()).toEqual([
      'answered',
      'dayLimit',
      'dayLimit',
    ]);
    expect(model.requests).toHaveLength(1);
  });

  it('то же, пока модель думает: отказ не ждёт первого ответа', async () => {
    const slow = held();
    const model = new ScriptedAgentModel(slow.reply, answer, answer);
    const app = agentApp(dir(), { model, limits: limits({ perDay: 1 }) });
    const marina = operations(app);
    const first = marina.ask('1');
    await Bun.sleep(20);
    expect(await marina.ask('2')).toEqual({ outcome: 'dayLimit' });
    expect(await marina.ask('3')).toEqual({ outcome: 'dayLimit' });
    slow.release();
    expect(await first).toEqual({ outcome: 'answered' });
    expect(model.requests).toHaveLength(1);
  });

  it('предел месяца 1, два человека: отвечают одному', async () => {
    const slow = held();
    const model = new ScriptedAgentModel(slow.reply, answer);
    const app = agentApp(dir(), { model, limits: limits({ perMonth: 1 }) });
    const first = operations(app).ask('1');
    await Bun.sleep(20);
    expect(await operations(app, OLEG).ask('2')).toMatchObject({
      outcome: 'monthLimit',
    });
    slow.release();
    expect(await first).toEqual({ outcome: 'answered' });
  });

  it('вопрос без итога в перерыв не идёт', async () => {
    const slow = held();
    const model = new ScriptedAgentModel(failure, failure, slow.reply, failure);
    const app = agentApp(dir(), { model });
    const marina = operations(app);
    await marina.ask('1');
    await marina.ask('2');
    const third = marina.ask('3');
    await Bun.sleep(20);
    expect(await marina.ask('4')).toEqual({
      outcome: 'paused',
      until: NOW + HOUR,
    });
    slow.release();
    expect(await third).toEqual({ outcome: 'answered' });
  });
});

describe('ask: перезапуск', () => {
  const dir = useTempDir('agent-restart-');

  it('новое приложение на том же файле помнит предел суток', async () => {
    const start = () =>
      agentApp(dir(), {
        model: new ScriptedAgentModel(answer),
        limits: limits({ perDay: 1 }),
      });
    await operations(start()).ask('1');
    expect(await operations(start()).ask('2')).toEqual({ outcome: 'dayLimit' });
  });

  it('и перерыв', async () => {
    const start = () =>
      agentApp(dir(), {
        model: new ScriptedAgentModel(failure, failure, failure),
      });
    const first = operations(start());
    for (let n = 0; n < 3; n++) await first.ask(`${n}`);
    expect(await operations(start()).ask('ещё')).toEqual({
      outcome: 'paused',
      until: NOW + HOUR,
      again: true,
    });
  });
});
