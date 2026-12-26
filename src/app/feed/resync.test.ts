import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { ok } from '#core/kernel/result/result';
import { TEST_NOW, testAppContext } from '#core/testing/app-context';
import type { Publisher } from './feed.types';
import { Resync } from './resync';

const WAIT = 7;
const MIN = 10;
const MAX = 80;

const SECRET = 'слова человека';

type Outcome = Awaited<ReturnType<Publisher['resync']>>;

/** Таймеры не идут сами: тест смотрит заведённые и зовёт нужный. */
function fakeTimers() {
  const armed = new Set<{ ms: number; run: () => void; unref(): void }>();
  /** Заведённые, но оставленные держать процесс. */
  const holding = new Set<object>();
  const set = spyOn(globalThis, 'setTimeout').mockImplementation(((
    run: () => void,
    ms = 0,
  ) => {
    const timer = { ms, run, unref: () => void holding.delete(timer) };
    armed.add(timer);
    holding.add(timer);
    return timer;
  }) as unknown as typeof setTimeout);
  const clear = spyOn(globalThis, 'clearTimeout').mockImplementation(((
    timer: never,
  ) => {
    armed.delete(timer);
  }) as typeof clearTimeout);
  return {
    armed: () => [...armed].map((timer) => timer.ms),
    holding: () => holding.size,
    fire(ms: number) {
      const timer = [...armed].find((t) => t.ms === ms);
      if (!timer) throw new Error(`нет таймера на ${ms}`);
      armed.delete(timer);
      timer.run();
    },
    restore() {
      set.mockRestore();
      clear.mockRestore();
    },
  };
}

let timers: ReturnType<typeof fakeTimers>;
beforeEach(() => {
  timers = fakeTimers();
});
afterEach(() => timers.restore());

/** Очередь микрозадач — до конца; `Bun.sleep` таймером не пользуется. */
const flush = () => Bun.sleep(0);

function setup(run?: Publisher['resync']) {
  const ctx = testAppContext();
  /** Начатые прогоны; кончает их тест. */
  const runs: PromiseWithResolvers<Outcome>[] = [];
  const resync = new Resync({
    publisher: 'board',
    run:
      run ??
      (() => {
        const next = Promise.withResolvers<Outcome>();
        runs.push(next);
        return next.promise;
      }),
    logger: ctx.app.logger,
    clock: ctx.app.clock,
    times: { resyncWaitMs: WAIT, resyncMs: MIN, resyncMaxMs: MAX },
  });
  const halt = new AbortController();
  const enter = (retry = true) => resync.enter({ stopped: halt.signal, retry });
  const end = async (outcome: Outcome = ok()) => {
    runs.at(-1)?.resolve(outcome);
    await flush();
  };
  const dirty = () => end(ok({ processed: 0, failed: 3 }));
  /** Пауза вышла. */
  const after = async (ms: number) => {
    timers.fire(ms);
    await flush();
  };
  const logged = () => ctx.logs.map((l) => [l.level, l.meta] as const);
  const levels = () => ctx.logs.map((l) => l.level);
  return {
    ctx,
    resync,
    runs,
    halt,
    enter,
    end,
    dirty,
    after,
    logged,
    levels,
  };
}

describe('Resync: исходы', () => {
  test.each([
    ['Ok без отчёта', ok()],
    ['failed: 0', ok({ processed: 2, failed: 0 })],
  ])('чисто (%s) — без повтора и записей', async (_c, outcome) => {
    const s = setup();
    s.enter();
    s.resync.need(['start']);
    await s.end(outcome);

    await s.after(MIN);

    expect(s.runs).toHaveLength(1);
    expect(timers.armed()).toEqual([]);
    expect(s.logged()).toEqual([]);
  });

  test.each([
    [
      'failed: 3',
      () => Promise.resolve(ok({ processed: 0, failed: 3 })),
      'записей с отказом: 3',
    ],
    [
      'Err',
      () => Promise.resolve(CoreErrors.SERVER_INTERNAL.err()),
      'SERVER_INTERNAL',
    ],
    ['бросок', () => Promise.reject(new TypeError(SECRET)), 'TypeError'],
    [
      'синхронный бросок',
      (): Promise<Outcome> => {
        throw new RangeError(SECRET);
      },
      'RangeError',
    ],
  ])('нечисто (%s) — повтор и одна запись', async (_c, outcome, error) => {
    let count = 0;
    const s = setup(() => {
      count += 1;
      return outcome();
    });
    s.enter();
    s.resync.need(['start']);
    await flush();

    await s.after(MIN);

    expect(count).toBe(2);
    expect(s.logged()).toEqual([['warn', { publisher: 'board', error }]]);
    expect(JSON.stringify(s.ctx.logs)).not.toContain(SECRET);
  });

  test('чистый после нечистого — info с длительностью, полоса заново', async () => {
    const s = setup();
    s.enter();
    s.resync.need(['start']);
    await s.dirty();
    await s.after(MIN);
    s.ctx.setNow(TEST_NOW + 500);
    await s.end();
    await s.after(MIN);
    s.resync.need(['skipped']);
    await s.dirty();

    expect(s.logged()).toEqual([
      ['warn', { publisher: 'board', error: 'записей с отказом: 3' }],
      ['info', { publisher: 'board', ms: 500 }],
      ['warn', { publisher: 'board', error: 'записей с отказом: 3' }],
    ]);
  });
});

describe('Resync: паузы и поводы во время прогона', () => {
  test('нечистые подряд — вдвое реже до предела; чистый — счёт с начала', async () => {
    const s = setup();
    s.enter();
    s.resync.need(['start']);
    const pauses: number[] = [];
    const next = async () => {
      const [ms = 0] = timers.armed();
      pauses.push(ms);
      await s.after(ms);
    };

    for (let i = 0; i < 6; i++) {
      await s.dirty();
      await next();
    }
    await s.end();
    await next();
    s.resync.need(['skipped']);
    await s.dirty();
    await next();

    expect(pauses).toEqual([10, 20, 40, 80, 80, 80, 10, 10]);
  });

  test('после чистого два повода — один прогон, не раньше паузы', async () => {
    const s = setup();
    s.enter();
    s.resync.need(['start']);
    await s.end();

    s.resync.need(['lost']);
    s.resync.need(['skipped']);
    expect(s.runs).toHaveLength(1);
    await s.after(MIN);
    expect(s.runs).toHaveLength(2);
    await s.end();
    await s.after(MIN);

    expect(s.runs).toHaveLength(2);
    expect(timers.armed()).toEqual([]);
  });

  test.each([
    ['чистого', ok()],
    ['нечистого', ok({ processed: 0, failed: 1 })],
  ])(
    'три повода во время прогона — один следующий, после %s',
    async (_c, outcome) => {
      const s = setup();
      s.enter();
      s.resync.need(['start']);

      s.resync.need(['lost']);
      s.resync.need(['returned']);
      s.resync.need(['skipped']);
      await s.end(outcome);
      await s.after(MIN);
      await s.end();
      await s.after(MIN);

      expect(s.runs).toHaveLength(2);
    },
  );

  test('пустой набор — ничего', () => {
    const s = setup();
    s.enter();

    s.resync.need([]);

    expect(s.runs).toEqual([]);
  });
});

describe('Resync: returned', () => {
  /** Три нечистых подряд: идёт пауза в четыре минуты. */
  async function deep() {
    const s = setup();
    s.enter();
    s.resync.need(['start']);
    await s.dirty();
    await s.after(10);
    await s.dirty();
    await s.after(20);
    await s.dirty();
    return s;
  }

  test('skipped в длинной паузе её не трогает', async () => {
    const s = await deep();
    s.ctx.setNow(TEST_NOW + MIN);

    s.resync.need(['skipped']);

    expect(s.runs).toHaveLength(3);
    expect(timers.armed()).toEqual([40]);
  });

  test('минута прошла — прогон сразу, счёт с начала', async () => {
    const s = await deep();
    s.ctx.setNow(TEST_NOW + MIN);

    s.resync.need(['returned']);

    expect(s.runs).toHaveLength(4);
    expect(timers.armed()).not.toContain(40);
    await s.dirty();
    expect(timers.armed()).toEqual([10]);
  });

  test('в первой минуте — по её концу', async () => {
    const s = await deep();
    s.ctx.setNow(TEST_NOW + 4);

    s.resync.need(['returned']);

    expect(s.runs).toHaveLength(3);
    expect(timers.armed()).toEqual([6]);
    await s.after(6);
    expect(s.runs).toHaveLength(4);
  });

  test('минута — от конца прогона, а не от его начала', async () => {
    const s = setup();
    s.enter();
    s.resync.need(['start']);
    s.ctx.setNow(TEST_NOW + 100);
    await s.dirty();
    s.ctx.setNow(TEST_NOW + 104);

    s.resync.need(['returned']);

    expect(s.runs).toHaveLength(1);
    expect(timers.armed()).toEqual([MIN - 4]);
  });

  test('часы перевели назад — всё равно не дольше минуты', async () => {
    const s = await deep();
    s.ctx.setNow(TEST_NOW - 1000);

    s.resync.need(['returned']);

    expect(timers.armed()).toEqual([MIN]);
    s.ctx.setNow(TEST_NOW - 1000 + 4);
    s.resync.need(['returned']);
    expect(timers.armed()).toEqual([MIN - 4]);
  });

  test('во время прогона — пауза после него снова минута', async () => {
    const s = await deep();
    await s.after(40);

    s.resync.need(['returned']);
    await s.dirty();

    expect(timers.armed()).toEqual([10]);
  });
});

describe('Resync: зависшая и settled', () => {
  /** Кончилось ли ожидание на этот момент. */
  async function watch(s: ReturnType<typeof setup>) {
    const state = { done: false };
    void s.resync.settled().then(() => {
      state.done = true;
    });
    await flush();
    return state;
  }

  test('вышло время — ждать перестали, warn один; вернулась — info и следующий прогон', async () => {
    const s = setup();
    s.enter();
    s.resync.need(['start']);
    const held = await watch(s);
    expect(held.done).toBe(false);

    s.ctx.setNow(TEST_NOW + WAIT);
    await s.after(WAIT);
    s.resync.need(['lost']);
    s.resync.need(['returned']);

    expect(held.done).toBe(true);
    expect((await watch(s)).done).toBe(true);
    expect(s.runs).toHaveLength(1);
    s.ctx.setNow(TEST_NOW + WAIT + 100);
    await s.end();
    await s.after(MIN);
    expect(s.runs).toHaveLength(2);
    expect(s.logged()).toEqual([
      ['warn', { publisher: 'board' }],
      ['info', { publisher: 'board', ms: 100 }],
    ]);
  });

  test('долгая и нечистая — причина отказа не спрятана', async () => {
    const s = setup();
    s.enter();
    s.resync.need(['start']);
    await s.after(WAIT);

    await s.dirty();

    expect(s.levels()).toEqual(['warn', 'info', 'warn']);
  });

  test('успела в срок — таймер срока снят', async () => {
    const s = setup();
    s.enter();
    s.resync.need(['start']);

    await s.end();

    expect(timers.armed()).toEqual([MIN]);
  });

  test('назначенный повтор не ждут', async () => {
    const s = setup();
    s.enter();
    s.resync.need(['start']);
    const running = await watch(s);
    await s.dirty();

    expect(running.done).toBe(true);
    expect((await watch(s)).done).toBe(true);
    expect(timers.armed()).toEqual([MIN]);
  });
});

describe('Resync: остановка', () => {
  test('ни срок ожидания, ни повтор не держат процесс', async () => {
    const s = setup();
    s.enter();
    s.resync.need(['start']);
    await s.dirty();

    expect(timers.armed()).toEqual([MIN]);
    expect(timers.holding()).toBe(0);
  });

  test('остановлен, но вызов ещё не кончен — исход таймера не ставит', async () => {
    const s = setup();
    s.enter();
    s.resync.need(['start']);

    s.halt.abort();
    await s.dirty();

    expect(timers.armed()).toEqual([]);
  });

  test('leave в паузе — таймер снят, следующий вызов сверяет сразу', async () => {
    const s = setup();
    s.enter();
    s.resync.need(['start']);
    await s.dirty();

    s.resync.leave();

    expect(timers.armed()).toEqual([]);
    s.enter();
    expect(s.runs).toHaveLength(2);
  });

  test('исход прогона после leave таймеров не ставит', async () => {
    const s = setup();
    s.enter();
    s.resync.need(['start']);
    s.resync.need(['skipped']);

    s.resync.leave();
    await s.dirty();

    expect(timers.armed()).toEqual([]);
    expect(s.runs).toHaveLength(1);
  });

  test.each(['остановлен', 'вне вызова', 'после leave'])(
    'need (%s) прогона не начинает',
    (state) => {
      const s = setup();
      if (state !== 'вне вызова') s.enter();
      if (state === 'остановлен') s.halt.abort();
      if (state === 'после leave') s.resync.leave();

      s.resync.need(['start']);

      expect(s.runs).toEqual([]);
    },
  );
});

describe('Resync: catchUp', () => {
  test('постоянно нечистая — один прогон на вызов, без паузы', async () => {
    const s = setup();
    for (let call = 1; call <= 3; call++) {
      s.enter(false);
      if (call === 1) s.resync.need(['start']);
      await s.dirty();

      expect(s.runs).toHaveLength(call);
      expect(timers.armed()).toEqual([]);
      s.resync.leave();
    }
  });

  test('повод после чистой — сразу, минуты нет', async () => {
    const s = setup();
    s.enter(false);
    s.resync.need(['start']);
    await s.end();

    s.resync.need(['skipped']);

    expect(s.runs).toHaveLength(2);
  });

  test('returned после прогона — сразу: паузы, которую укорачивать, нет', async () => {
    const s = setup();
    s.enter(false);
    s.resync.need(['start']);
    await s.end();

    s.resync.need(['returned']);

    expect(s.runs).toHaveLength(2);
  });

  test('повод во время прогона — второй тут же, и settled ждёт его', async () => {
    const s = setup();
    s.enter(false);
    s.resync.need(['start']);
    let settled = false;
    void s.resync.settled().then(() => {
      settled = true;
    });
    s.resync.need(['skipped']);

    await s.dirty();

    expect(s.runs).toHaveLength(2);
    expect(settled).toBe(false);
    await s.dirty();
    expect(settled).toBe(true);
    expect(s.runs).toHaveLength(2);
  });

  test('после нечистой start() начинает прогон сразу, дальше паузы', async () => {
    const s = setup();
    s.enter(false);
    s.resync.need(['start']);
    await s.dirty();
    s.resync.leave();

    s.enter();

    expect(s.runs).toHaveLength(2);
    await s.dirty();
    // Прогоны `catchUp` паузу не растянули.
    expect(timers.armed()).toEqual([MIN]);
  });

  test('нечистая кончилась уже в следующем вызове — повтор в нём', async () => {
    const s = setup();
    s.enter(false);
    s.resync.need(['start']);
    s.resync.leave();
    s.enter(false);

    await s.dirty();

    expect(s.runs).toHaveLength(2);
  });
});

test('повтор идёт через конец вызова и кончился чисто — лишнего прогона нет', async () => {
  const s = setup();
  s.enter();
  s.resync.need(['start']);
  await s.dirty();
  await s.after(MIN);
  s.resync.leave();
  s.enter(false);

  await s.end();

  expect(s.runs).toHaveLength(2);
});
