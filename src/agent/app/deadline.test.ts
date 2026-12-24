import { describe, expect, it, jest } from 'bun:test';
import {
  ScriptedAgentModel,
  type ScriptedReply,
  testTrace,
  useTempDir,
} from '#core/testing/index';
import {
  type AgentApp,
  agentApp,
  calls,
  operations,
  questionsIn,
  text,
  toolSet,
} from './agent.test-kit';
import type { AgentModel, AgentReply } from './agent-model';
import { Deadline, Expired } from './deadline';

/** Зависший: о вызове сообщает, кончается — только когда скажет тест. */
function hung<T>() {
  const reached = Promise.withResolvers<void>();
  const end = Promise.withResolvers<T>();
  const enter = () => {
    reached.resolve();
    return end.promise;
  };
  return { enter, reached: reached.promise, ...end };
}

/** Даёт пройти всему, что ждёт не таймера. */
const settle = () => new Promise<void>((done) => setImmediate(done));

async function faked(run: () => Promise<void>): Promise<void> {
  jest.useFakeTimers();
  try {
    await run();
  } finally {
    jest.useRealTimers();
  }
}

/** Вопрос, который дошёл до зависшего и прождал минуту. */
async function outwait(app: AgentApp, reached: Promise<void>) {
  const asked = operations(app).ask('?', false, testTrace('r-slow'));
  let done = false;
  void asked.then(() => {
    done = true;
  });
  await reached;
  jest.advanceTimersByTime(59_999);
  await settle();
  expect(done).toBe(false);
  jest.advanceTimersByTime(1);
  return asked;
}

const warnings = (app: AgentApp) => app.logs.filter((l) => l.source === 'ask');

const timeout = (at: string) => [
  expect.objectContaining({
    level: 'warn',
    message: 'Агент не ответил',
    meta: { step: 'timeout', at, correlationId: 'r-slow' },
  }),
];

describe('Deadline', () => {
  it('срок вышел между ожиданиями: следующее не начинается', () =>
    faked(async () => {
      const deadline = new Deadline(10);
      jest.advanceTimersByTime(10);
      await settle();
      let started = false;
      const waited = deadline.wait(() => {
        started = true;
        return 1;
      });
      await expect(waited).rejects.toBeInstanceOf(Expired);
      expect(started).toBe(false);
    }));
});

describe('ask: минута на ответ', () => {
  const dir = useTempDir('agent-minute-');

  it('59 999 мс — ждёт, 60 000 — failed, signal прерван, цены нет', () =>
    faked(async () => {
      const slow = hung<AgentReply>();
      let signal: AbortSignal | undefined;
      const model = new ScriptedAgentModel((_, given) => {
        signal = given;
        return slow.enter();
      });
      const app = agentApp(dir(), { model });
      expect(await outwait(app, slow.reached)).toEqual({ outcome: 'failed' });
      expect(signal?.aborted).toBe(true);
      expect((await questionsIn(dir()))[0]).toMatchObject({
        outcome: 'failed',
      });
      expect((await questionsIn(dir()))[0]).not.toHaveProperty('cost');
      expect(warnings(app)).toEqual(timeout('model'));
      expect(jest.getTimerCount()).toBe(0);
    }));

  it('модель, что бросает по signal, — тоже timeout, а не model', () =>
    faked(async () => {
      const slow = hung<AgentReply>();
      // Без `async`: отказ приходит прямо из обработчика `abort`.
      const model: AgentModel = {
        reply: (_, signal) => {
          signal.addEventListener('abort', () =>
            slow.reject(new DOMException('прерван', 'AbortError')),
          );
          return slow.enter();
        },
      };
      const app = agentApp(dir(), { model });
      expect(await outwait(app, slow.reached)).toEqual({ outcome: 'failed' });
      expect(warnings(app)).toEqual(timeout('model'));
    }));

  it('завис инструмент: цена первого обращения, второго нет', () =>
    faked(async () => {
      const slow = hung<{ text: string }>();
      const { set } = toolSet('a', ['list'], { call: slow.enter });
      const model = new ScriptedAgentModel(calls('list'), text('поздно'));
      const app = agentApp(dir(), { model, sets: [set] });
      expect(await outwait(app, slow.reached)).toEqual({ outcome: 'failed' });
      expect((await questionsIn(dir()))[0]).toMatchObject({ cost: 1 });
      expect(warnings(app)).toEqual(timeout('calls'));
      slow.resolve({ text: 'итог' });
      await settle();
      expect(model.requests).toHaveLength(1);
    }));

  it('прерванный набор ошибкой не пишется', () =>
    faked(async () => {
      const slow = hung<{ text: string }>();
      const { set } = toolSet('a', ['list'], {
        call: ({ signal }) => {
          signal.addEventListener('abort', () =>
            slow.reject(new DOMException('прерван', 'AbortError')),
          );
          return slow.enter();
        },
      });
      const model = new ScriptedAgentModel(calls('list'));
      const app = agentApp(dir(), { model, sets: [set] });
      await outwait(app, slow.reached);
      await settle();
      expect(app.logs.filter((l) => l.level === 'error')).toEqual([]);
      expect(warnings(app)).toEqual(timeout('calls'));
    }));

  it.each(['asker', 'tools'] as const)(
    'завис %s: цена 0, модель не звана',
    (at) =>
      faked(async () => {
        const slow = hung<never>();
        const model = new ScriptedAgentModel(text('а'));
        const { set } = toolSet('a', ['list'], { open: slow.enter });
        const app = agentApp(dir(), {
          model,
          ...(at === 'asker' ? { asker: slow.enter } : { sets: [set] }),
        });
        expect(await outwait(app, slow.reached)).toEqual({
          outcome: 'failed',
        });
        expect((await questionsIn(dir()))[0]).toMatchObject({ cost: 0 });
        expect(warnings(app)).toEqual(timeout(at));
        expect(model.requests).toHaveLength(0);
      }),
  );

  it('минута — одна на весь обмен, а не на обращение', () =>
    faked(async () => {
      const first = hung<AgentReply>();
      const second = hung<AgentReply>();
      const model = new ScriptedAgentModel(first.enter, second.enter);
      const { set } = toolSet('a', ['list']);
      const app = agentApp(dir(), { model, sets: [set] });
      const asked = operations(app).ask('?');
      await first.reached;
      jest.advanceTimersByTime(40_000);
      first.resolve(calls('list'));
      await second.reached;
      jest.advanceTimersByTime(20_000);
      expect(await asked).toEqual({ outcome: 'failed' });
    }));

  it('ответ вовремя: таймер снят, signal цел', () =>
    faked(async () => {
      let signal: AbortSignal | undefined;
      const answer: ScriptedReply = (_, given) => {
        signal = given;
        return text('а') as never;
      };
      const app = agentApp(dir(), { model: new ScriptedAgentModel(answer) });
      expect(await operations(app).ask('?')).toEqual({ outcome: 'answered' });
      expect(jest.getTimerCount()).toBe(0);
      jest.advanceTimersByTime(60_000);
      expect(signal?.aborted).toBe(false);
    }));

  it('неудача до минуты: таймер снят', () =>
    faked(async () => {
      const app = agentApp(dir());
      expect(await operations(app).ask('?')).toEqual({ outcome: 'failed' });
      expect(jest.getTimerCount()).toBe(0);
    }));
});

const LATE = 'Ответ модели пришёл после срока';

describe('ask: ответ после минуты', () => {
  const dir = useTempDir('agent-late-');

  const lateLines = (app: AgentApp) =>
    app.logs.filter((l) => l.message === LATE);

  async function lateApp(
    end: (slow: PromiseWithResolvers<AgentReply>) => void,
  ) {
    const slow = hung<AgentReply>();
    const model = new ScriptedAgentModel(slow.enter, text('новый'));
    const app = agentApp(dir(), { model });
    await outwait(app, slow.reached);
    end(slow);
    await settle();
    return { app, model };
  }

  it('строка с ценой; в разговор и в «Вопрос» не идёт', () =>
    faked(async () => {
      const { app, model } = await lateApp((slow) =>
        slow.resolve(text('опоздавший', 7)),
      );
      expect(lateLines(app)).toEqual([
        expect.objectContaining({
          level: 'warn',
          source: 'ask',
          meta: { correlationId: 'r-slow', cost: 7 },
        }),
      ]);
      expect(JSON.stringify(app.logs)).not.toContain('опоздавший');
      expect(await operations(app).answer()).toEqual({});
      expect(await questionsIn(dir())).toHaveLength(1);
      expect((await questionsIn(dir()))[0]).not.toHaveProperty('cost');
      await operations(app).ask('ещё');
      expect(model.requests[1]?.messages).toEqual([
        { role: 'user', text: 'ещё' },
      ]);
    }));

  it.each([
    ['без цены', { kind: 'text', text: 'а' }],
    ['с негодной ценой', { kind: 'text', text: 'а', cost: -1 }],
    ['не по форме', null],
  ])('ответ %s — строка без cost', (_, reply) =>
    faked(async () => {
      const { app } = await lateApp((slow) =>
        slow.resolve(reply as AgentReply),
      );
      expect(lateLines(app)[0]?.meta).toEqual({ correlationId: 'r-slow' });
    }),
  );

  it('поздний бросок — строки нет', () =>
    faked(async () => {
      const { app } = await lateApp((slow) => slow.reject(new Error('поздно')));
      expect(lateLines(app)).toEqual([]);
      expect(warnings(app)).toEqual(timeout('model'));
    }));

  it('ответ вовремя — строки о сроке нет', () =>
    faked(async () => {
      const app = agentApp(dir(), {
        model: new ScriptedAgentModel(text('а')),
      });
      await operations(app).ask('?');
      await settle();
      expect(lateLines(app)).toEqual([]);
    }));
});
