import { describe, expect, spyOn, test } from 'bun:test';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { useTempDir } from '#core/testing/temp-dir';
import type { EventEnvelope } from '../events/event-envelope';
import { EventStages, type StageTimes } from './event-stages';
import {
  added,
  CardEvents,
  gate,
  journal,
  publisher,
  until,
  watched,
  world,
} from './feed-reader.test-kit';
import { PublisherLoop } from './publisher-loop';
import { Resync } from './resync';

const dir = useTempDir();

/** Срок или пауза, которых тест не дождётся. */
const NEVER = 3_600_000;
/** Срок этапа, который тест дожидается: с запасом на занятую машину. */
const DEADLINE = 200;

/** Наборы поводов, отданные сверке; пустой набор — ничего. */
const needed = (need: { mock: { calls: unknown[][] } }) =>
  need.mock.calls
    .map(([reasons]) => reasons as string[])
    .filter((reasons) => reasons.length > 0);

const titleOf = (e: EventEnvelope) => (e.payload as { title: string }).title;

/** Читатели одного приложения: этапы общие, шина и закладка — свои. */
async function setup(times: Partial<StageTimes> = {}, pollMs = NEVER) {
  const w = world();
  const stages = new EventStages({
    api: w.api,
    bus: w.bus,
    logger: w.app.logger,
    times: { stageMs: NEVER, retryMs: [0, 0], ...times },
  });
  const reader = async (name: string) => {
    const feed = journal(w.app.clock, name);
    const progress = watched(dir().file(`${name}.json`));
    await progress.file.write({ cursor: null });
    const loop = new PublisherLoop({
      app: 'school',
      feed: feed.bus,
      publisher: publisher(feed, progress, { name }),
      stages,
      logger: w.app.logger,
      clock: w.app.clock,
      times: {
        pollMs,
        downMs: NEVER,
        resyncWaitMs: NEVER,
        resyncMs: NEVER,
        resyncMaxMs: NEVER,
      },
    });
    const send = async (...titles: string[]) => {
      const envelopes = titles.map(added);
      await feed.append(
        envelopes.map((envelope) => ({ envelope, to: 'all' as const })),
      );
      return envelopes;
    };
    /** Этапы, какими их видит следующий запуск. */
    const stored = async () =>
      (
        (await progress.file.read()) as {
          event?: { stages: Record<string, unknown> };
        }
      ).event?.stages;
    /** Файл прежнего запуска: этап начат `launches` раз и не дошёл. */
    const crashed = async (stage: string, launches: number, title = 'раз') => {
      const [envelope] = await send(title);
      await progress.file.write({
        cursor: null,
        event: {
          eventId: envelope?.eventId,
          stages: { [stage]: { launches, done: false } },
        },
      });
    };
    /** Всё, что писалось про этап, по порядку. */
    const history = (stage: string) =>
      progress.writes.flatMap((value) => {
        const state = (value as { event?: { stages: object } }).event?.stages;
        return state && stage in state
          ? [(state as Record<string, unknown>)[stage]]
          : [];
      });
    /** `catchUp`: без пауз между попытками. */
    const drain = () => loop.drain(new AbortController().signal);
    /** `start`: с паузами; `stop` ждёт конца цикла. */
    const start = () => {
      const halt = new AbortController();
      const done = loop.run(halt.signal);
      return {
        stop: () => {
          halt.abort();
          return done;
        },
      };
    };
    return { progress, send, stored, crashed, history, drain, start };
  };
  const board = await reader('board');
  /** Реакции, которые позваны на событие. */
  const called = (title: string) =>
    w.calls.filter((c) => c.endsWith(`:${title}`)).map((c) => c.split(':')[0]);
  const errors = () =>
    w.logged().flatMap(([level, meta]) => {
      if (level !== 'error') return [];
      const { reaction, error } = meta as Record<string, string>;
      return [[reaction, error]];
    });
  return { ...w, ...board, reader, called, errors };
}

const answer = (result: unknown) => () => Promise.resolve(result);
const internal = () => CoreErrors.SERVER_INTERNAL.err();
const conflict = () =>
  CoreErrors.VERSION_CONFLICT.err({ aggregate: 'card', uuid: 'u' });
const denied = () =>
  CoreErrors.ACCESS_DENIED.err({ rule: 'r', denyMessage: 'нет' });
const refused = () =>
  CoreErrors.SERVICE_REFUSED.err({ service: 'todo', code: 'ALIEN_CODE' });

const started = (launches: number) => ({ launches, done: false });
const passed = (launches: number) => ({ launches, done: true });

describe('EventStages: попытки', () => {
  test('временный отказ, затем Ok — этап пройден, записей нет', async () => {
    const s = await setup();
    let left = 1;
    s.behaviour.set('first', () =>
      Promise.resolve(left-- > 0 ? internal() : undefined),
    );
    await s.send('раз');

    await s.drain();

    expect(s.called('раз')).toEqual(['first', 'first', 'second', 'wide']);
    expect(s.errors()).toEqual([]);
  });

  test.each([
    ['SERVER_INTERNAL', internal],
    ['VERSION_CONFLICT', conflict],
  ])(
    'всегда %s — три вызова, пропуск, следующее событие прошло',
    async (code, fail) => {
      using need = spyOn(Resync.prototype, 'need');
      const s = await setup();
      s.behaviour.set('first', (e) =>
        Promise.resolve(titleOf(e) === 'раз' ? fail() : undefined),
      );
      await s.send('раз', 'два');

      await s.drain();

      expect(s.called('раз')).toEqual([
        'first',
        'first',
        'first',
        'second',
        'wide',
      ]);
      expect(s.called('два')).toEqual(['first', 'second', 'wide']);
      expect(s.errors()).toEqual([['base/first', code]]);
      expect(needed(need)).toEqual([['start'], ['skipped']]);
    },
  );

  test.each([
    ['ACCESS_DENIED', denied],
    ['SERVICE_REFUSED', refused],
  ])('постоянный отказ %s — один вызов и пропуск', async (code, fail) => {
    using need = spyOn(Resync.prototype, 'need');
    const s = await setup();
    s.behaviour.set('first', answer(fail()));
    await s.send('раз');

    await s.drain();

    expect(s.called('раз')).toEqual(['first', 'second', 'wide']);
    expect(s.errors()).toEqual([['base/first', code]]);
    expect(needed(need)).toEqual([['start'], ['skipped']]);
  });

  test('бросок react приложения — один вызов', async () => {
    const s = await setup();
    const react = s.api.react.bind(s.api);
    let attempts = 0;
    s.api.react = (reaction, envelope) => {
      if (reaction.name !== 'first') return react(reaction, envelope);
      attempts += 1;
      return Promise.reject(new RangeError('сбой'));
    };
    await s.send('раз');

    await s.drain();

    expect(attempts).toBe(1);
    expect(s.errors()).toEqual([['base/first', 'RangeError']]);
  });

  test('между попытками — паузы по порядку', async () => {
    // После попыток читатель ждёт двух отметок издателя — опросами.
    const s = await setup({ retryMs: [30, 90] }, 1);
    const at: number[] = [];
    s.behaviour.set('first', () => {
      at.push(performance.now());
      return Promise.resolve(internal());
    });
    await s.send('раз');
    const run = s.start();

    await until(() => s.calls.length === 5);
    await run.stop();

    const [one, two, three] = at as [number, number, number];
    expect(two - one).toBeGreaterThanOrEqual(28);
    expect(three - two).toBeGreaterThanOrEqual(88);
  });

  test('catchUp — три попытки без пауз', async () => {
    const s = await setup({ retryMs: [NEVER, NEVER] });
    s.behaviour.set('first', answer(internal()));
    await s.send('раз');

    await s.drain();

    expect(s.called('раз').filter((r) => r === 'first')).toHaveLength(3);
  });
});

describe('EventStages: счёт запусков', () => {
  test('«начата» записана до вызова, один раз на все попытки', async () => {
    const s = await setup();
    const seen: unknown[] = [];
    s.behaviour.set('first', async () => {
      seen.push((await s.stored())?.['base/first']);
      return internal();
    });
    await s.send('раз');

    await s.drain();

    expect(seen).toEqual([started(1), started(1), started(1)]);
    // Повторы кончены: счёт возвращён, пока спрашивают издателя.
    expect(s.history('base/first').at(-1)).toEqual(passed(0));
  });

  test('у следующего события счёт свой и тоже записан до вызова', async () => {
    const s = await setup();
    const seen: unknown[] = [];
    s.behaviour.set('first', async () => {
      seen.push((await s.stored())?.['base/first']);
    });
    await s.send('раз', 'два');

    await s.drain();

    expect(seen).toEqual([started(1), started(1)]);
  });

  test('«начата» не записалась — вызова нет; дозапись не растит счёт', async () => {
    const s = await setup();
    let broken = true;
    s.progress.control.fail = (value) =>
      broken && JSON.stringify(value).includes('base/first');
    await s.send('раз');

    await s.drain();
    await s.drain();
    expect(s.calls).toEqual([]);
    broken = false;
    await s.drain();

    expect(s.called('раз')).toEqual(['first', 'second', 'wide']);
    expect(s.history('base/first')[0]).toEqual(started(1));
    expect(s.history('base/first').at(-1)).toEqual(passed(1));
  });

  test.each([1, 2])(
    'недошедших запусков %i — этап идёт, счёт растёт',
    async (launches) => {
      const s = await setup();
      await s.crashed('base/first', launches);

      await s.drain();

      expect(s.called('раз')).toEqual(['first', 'second', 'wide']);
      expect(s.history('base/first').slice(0, 2)).toEqual([
        started(launches + 1),
        passed(launches + 1),
      ]);
    },
  );

  test('три недошедших — не зовётся, error, следующее событие прошло', async () => {
    using need = spyOn(Resync.prototype, 'need');
    const s = await setup();
    await s.crashed('base/first', 3);
    await s.send('два');

    await s.drain();

    expect(s.called('раз')).toEqual(['second', 'wide']);
    expect(s.called('два')).toEqual(['first', 'second', 'wide']);
    expect(s.errors()).toEqual([
      ['base/first', 'процесс трижды не пережил этот этап'],
    ]);
    expect(s.history('base/first')[0]).toEqual(passed(3));
    expect(needed(need)).toEqual([['start'], ['skipped']]);
  });

  test('подписчики: «начата» до deliver, «пройдена» после', async () => {
    const s = await setup();
    const seen: unknown[] = [];
    s.bus.subscribe(CardEvents.added, async () => {
      seen.push((await s.stored())?.subscribers);
    });
    await s.send('раз');

    await s.drain();

    expect(seen).toEqual([started(1)]);
    expect(s.history('subscribers')).toEqual([started(1), passed(1)]);
  });

  test('подписчики после трёх недошедших запусков не зовутся', async () => {
    const s = await setup();
    let delivered = 0;
    s.bus.subscribe(CardEvents.added, async () => {
      delivered += 1;
    });
    await s.crashed('subscribers', 3);

    await s.drain();

    expect(delivered).toBe(0);
    expect(s.errors()).toEqual([
      ['subscribers', 'процесс трижды не пережил этот этап'],
    ]);
  });
});

describe('EventStages: срок этапа', () => {
  test('зависшая реакция: пропуск, следующие — сразу; вернулась — зовётся снова', async () => {
    const s = await setup({ stageMs: DEADLINE });
    const held = gate();
    s.behaviour.set('first', (e) =>
      titleOf(e) === 'раз' ? held.opened : Promise.resolve(),
    );
    await s.send('раз');
    const before = performance.now();

    await s.drain();
    expect(performance.now() - before).toBeGreaterThanOrEqual(DEADLINE - 2);
    await s.send('два', 'три');
    const next = performance.now();
    await s.drain();

    expect(performance.now() - next).toBeLessThan(DEADLINE);
    expect(s.called('раз')).toEqual(['first', 'second', 'wide']);
    expect(s.called('два')).toEqual(['second', 'wide']);
    expect(s.called('три')).toEqual(['second', 'wide']);
    expect(s.errors()).toEqual([
      ['base/first', 'не ответил вовремя'],
      ['base/first', 'прежний вызов ещё не вернулся'],
      ['base/first', 'прежний вызов ещё не вернулся'],
    ]);

    held.open();
    await Bun.sleep(5);
    await s.send('четыре');
    await s.drain();
    expect(s.called('четыре')).toEqual(['first', 'second', 'wide']);
  });

  test('зависли два вызова — зовётся, когда вернулись оба', async () => {
    const s = await setup({ stageMs: DEADLINE });
    const other = await s.reader('other');
    const holds = { раз: gate(), сосед: gate() };
    s.behaviour.set(
      'first',
      (e) =>
        holds[titleOf(e) as keyof typeof holds]?.opened ?? Promise.resolve(),
    );
    await s.send('раз');
    await other.send('сосед');
    await Promise.all([s.drain(), other.drain()]);

    holds.раз.open();
    await Bun.sleep(5);
    await s.send('два');
    await s.drain();
    expect(s.called('два')).toEqual(['second', 'wide']);

    holds.сосед.open();
    await Bun.sleep(5);
    await s.send('три');
    await s.drain();
    expect(s.called('три')).toEqual(['first', 'second', 'wide']);
  });

  test('вернулся в срок — таймер срока снят', async () => {
    const stageMs = 3_600_001;
    const s = await setup({ stageMs });
    await s.send('раз');
    using set = spyOn(globalThis, 'setTimeout');
    using clear = spyOn(globalThis, 'clearTimeout');

    await s.drain();

    const timers = set.mock.results.flatMap((result, i) =>
      set.mock.calls[i]?.[1] === stageMs ? [result.value] : [],
    );
    expect(timers).toHaveLength(4);
    const cleared: unknown[] = clear.mock.calls.map(([timer]) => timer);
    expect(timers.filter((t) => !cleared.includes(t))).toEqual([]);
  });

  test.each([
    ['отказом', (w: ReturnType<typeof gate>) => w.opened.then(internal)],
    [
      'броском',
      (w: ReturnType<typeof gate>) =>
        w.opened.then(() => Promise.reject(new Error('поздно'))),
    ],
  ])(
    'опоздавший исход (%s) не виден ни в файле, ни в логе',
    async (_c, late) => {
      const s = await setup({ stageMs: DEADLINE });
      const held = gate();
      const react = s.api.react.bind(s.api);
      s.api.react = (reaction, envelope) =>
        reaction.name === 'first'
          ? (late(held) as ReturnType<typeof react>)
          : react(reaction, envelope);
      await s.send('раз');
      await s.drain();
      const writes = s.progress.writes.length;
      const logs = s.ctx.logs.length;

      held.open();
      await Bun.sleep(10);

      expect(s.progress.writes.length).toBe(writes);
      expect(s.ctx.logs.length).toBe(logs);
    },
  );

  test('зависшие подписчики: пропуск по сроку; следующее событие зовёт всех и не ждёт', async () => {
    using need = spyOn(Resync.prototype, 'need');
    const s = await setup({ stageMs: DEADLINE });
    const other = await s.reader('other');
    const healthy: string[] = [];
    s.bus.subscribe(CardEvents.added, () => new Promise<void>(() => {}));
    s.bus.subscribe(CardEvents.added, async (e) => {
      healthy.push(titleOf(e));
    });
    await s.send('раз');
    await s.drain();

    await s.send('два');
    await s.drain();
    await other.send('сосед');
    await other.drain();

    expect(healthy).toEqual(['раз', 'два', 'сосед']);
    expect(s.errors()).toEqual([['subscribers', 'не ответил вовремя']]);
    expect(needed(need)).toEqual([['start'], ['skipped'], ['start']]);
  });
});

describe('EventStages: этап идёт один', () => {
  /** Второй издатель и придержанный вызов `first` на событии `title`. */
  async function two(title: string, times: Partial<StageTimes> = {}) {
    const s = await setup(times);
    const other = await s.reader('other');
    const held = gate();
    s.behaviour.set('first', (e) =>
      titleOf(e) === title ? held.opened : Promise.resolve(),
    );
    return { ...s, other, held };
  }

  test('после недошедшего запуска сосед не начинает, пока не записана отметка', async () => {
    const s = await two('раз');
    await s.crashed('base/first', 1);
    await s.other.send('сосед');
    // Медленный диск: отметка ложится не раньше, чем через 20 мс.
    const write = s.progress.write.bind(s.progress);
    s.progress.write = async (value) => {
      await Bun.sleep(20);
      await write(value);
    };
    let atNeighbour: unknown;
    const react = s.api.react.bind(s.api);
    s.api.react = async (reaction, envelope) => {
      if (titleOf(envelope) === 'сосед' && reaction.name === 'first') {
        atNeighbour = (await s.stored())?.['base/first'];
      }
      return react(reaction, envelope);
    };

    const alone = s.drain();
    await until(() => s.calls.length === 1);
    const next = s.other.drain();
    await Bun.sleep(30);

    expect(s.called('сосед')).toEqual([]);
    expect(s.other.history('base/first')).toEqual([]);
    s.held.open();
    await Promise.all([alone, next]);
    expect(atNeighbour).toEqual(passed(2));
    expect(s.called('сосед')).toEqual(['first', 'second', 'wide']);
  });

  test('ждёт идущий соседний этап; «начата» — только под замком', async () => {
    const s = await two('сосед');
    await s.crashed('base/first', 1);
    await s.other.send('сосед');

    const next = s.other.drain();
    await until(() => s.calls.length === 1);
    const alone = s.drain();
    await Bun.sleep(30);

    expect(s.called('раз')).toEqual([]);
    expect(await s.stored()).toEqual({ 'base/first': started(1) });
    s.held.open();
    await Promise.all([alone, next]);
    expect(s.called('раз')).toEqual(['first', 'second', 'wide']);
  });

  test('подписчики после недошедшего запуска — тоже одни', async () => {
    const s = await two('никто');
    await s.crashed('subscribers', 1);
    await s.other.send('сосед');
    const delivering = gate();
    let delivered = 0;
    s.bus.subscribe(CardEvents.added, (e) => {
      delivered += 1;
      return titleOf(e) === 'раз' ? delivering.opened : Promise.resolve();
    });

    const alone = s.drain();
    await until(() => delivered === 1);
    const next = s.other.drain();
    await Bun.sleep(30);

    expect(s.called('сосед')).toEqual([]);
    delivering.open();
    await Promise.all([alone, next]);
    expect(delivered).toBe(2);
  });

  test('зависший в одиночку отпускает соседа по сроку', async () => {
    const s = await two('раз', { stageMs: DEADLINE });
    await s.crashed('base/first', 1);
    await s.other.send('сосед');

    const alone = s.drain();
    await until(() => s.calls.length === 1);
    await s.other.drain();
    await alone;

    // `first` у соседа пропущен как зависший, остальное прошло.
    expect(s.called('сосед')).toEqual(['second', 'wide']);
  });

  test('пауза между попытками соседа не держит', async () => {
    const s = await two('никто', { retryMs: [NEVER, NEVER] });
    s.behaviour.set('first', (e) =>
      Promise.resolve(titleOf(e) === 'раз' ? internal() : undefined),
    );
    await s.crashed('base/first', 1);
    await s.other.send('сосед');
    const run = s.start();
    await until(() => s.calls.length === 1);

    await s.other.drain();

    expect(s.called('сосед')).toEqual(['first', 'second', 'wide']);
    await run.stop();
  });
});

/**
 * Пауза началась, когда отказ записан: счёт запусков вернулся к прежнему.
 * Не вернулся за секунду — расхождение покажет `expect` теста.
 */
async function paused(
  s: { stored(): Promise<unknown> },
  launches: number,
): Promise<void> {
  const expected = { 'base/first': started(launches) };
  const deadline = Date.now() + 1000;
  while (!Bun.deepEquals(await s.stored(), expected)) {
    if (Date.now() > deadline) return;
    await Bun.sleep(1);
  }
}

describe('EventStages: пауза и падение соседа', () => {
  test.each([0, 1])(
    'в паузе этап недошедшим не числится (было %i)',
    async (launches) => {
      const s = await setup({ retryMs: [NEVER, NEVER] });
      s.behaviour.set('first', answer(internal()));
      await s.crashed('base/first', launches);
      const run = s.start();
      await until(() => s.calls.length === 1);
      await paused(s, launches);

      // Процесс, убитый сейчас, оставит такой файл.
      expect(await s.stored()).toEqual({ 'base/first': started(launches) });
      await run.stop();
    },
  );
});

describe('EventStages: остановка', () => {
  test.each([0, 1])('в паузе — сразу, счёт прежний (%i)', async (launches) => {
    const s = await setup({ retryMs: [NEVER, NEVER] });
    s.behaviour.set('first', answer(internal()));
    await s.crashed('base/first', launches);
    const run = s.start();
    await until(() => s.calls.length === 1);
    await paused(s, launches);
    expect(await s.stored()).toEqual({ 'base/first': started(launches) });

    await run.stop();

    expect(s.calls).toEqual(['first:раз']);
    expect(await s.stored()).toEqual({ 'base/first': started(launches) });
    expect(s.errors()).toEqual([]);
  });

  test('ждущий замка уходит, ничего не записав', async () => {
    const s = await setup();
    const other = await s.reader('other');
    const held = gate();
    s.behaviour.set('first', () => held.opened);
    await other.send('сосед');
    await s.crashed('base/first', 1);
    const next = other.drain();
    await until(() => s.calls.length === 1);
    const writes = s.progress.writes.length;
    const run = s.start();
    await Bun.sleep(20);

    await run.stop();

    expect(s.progress.writes.length).toBe(writes);
    expect(s.called('раз')).toEqual([]);
    held.open();
    await next;
  });

  test('в ожидании замка перед повтором — счёт прежний', async () => {
    const s = await setup({ retryMs: [5, 5] });
    const other = await s.reader('other');
    await other.crashed('base/first', 1, 'сосед');
    const held = gate();
    let neighbour: Promise<void> | undefined;
    s.behaviour.set('first', (e) => {
      if (titleOf(e) === 'сосед') return held.opened;
      // Сосед встаёт в очередь, пока идёт эта попытка.
      neighbour ??= other.drain();
      return Bun.sleep(10).then(internal);
    });
    await s.send('раз');
    const run = s.start();
    await until(() => s.calls.includes('first:сосед'));
    await Bun.sleep(20);

    await run.stop();

    expect(s.called('раз')).toEqual(['first']);
    expect(await s.stored()).toEqual({ 'base/first': started(0) });
    held.open();
    await neighbour;
  });

  test('в зависшем этапе — по его сроку', async () => {
    const s = await setup({ stageMs: DEADLINE });
    s.behaviour.set('first', () => new Promise(() => {}));
    await s.send('раз');
    const run = s.start();
    await until(() => s.calls.length === 1);
    const before = performance.now();

    await run.stop();

    expect(performance.now() - before).toBeGreaterThanOrEqual(DEADLINE - 20);
    expect(s.calls).toEqual(['first:раз']);
    expect(await s.stored()).toEqual({ 'base/first': passed(1) });
  });
});
