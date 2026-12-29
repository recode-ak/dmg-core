import { describe, expect, spyOn, test } from 'bun:test';
import * as v from 'valibot';
import { EventDef } from '#core/domain/events/event-def';
import { ok } from '#core/kernel/result/result';
import { TEST_NOW } from '#core/testing/app-context';
import { useTempDir } from '#core/testing/temp-dir';
import { until } from '#core/testing/until';
import { EventStages } from './event-stages';
import type { FeedPage, Publisher } from './feed.types';
import { FeedError } from './feed-error';
import { FEED_STAGE_MS } from './limits';
import { FeedReader } from './feed-reader';
import {
  added,
  contract,
  gate,
  publisher,
  spied,
  watched,
  world,
} from './feed-reader.test-kit';
import { type FeedTimes, PublisherLoop } from './publisher-loop';
import { Resync, type ResyncReason } from './resync';

const dir = useTempDir();

/** Паузы, которых тест не дождётся: сработает лишь названная. */
const NEVER = 3_600_000;

function setup(overrides: Partial<Publisher> = {}) {
  const w = world();
  const progress = watched(dir().file('board.json'));
  const source = spied(w.feed);
  const board = publisher(source, progress, overrides);
  const stages = new EventStages({
    api: w.api,
    bus: w.bus,
    logger: w.app.logger,
  });
  const loop = (times: Partial<FeedTimes> = {}) =>
    new PublisherLoop({
      app: 'school',
      feed: w.feed.bus,
      publisher: board,
      stages,
      logger: w.app.logger,
      clock: w.app.clock,
      times: {
        pollMs: NEVER,
        downMs: NEVER,
        resyncWaitMs: NEVER,
        resyncMs: NEVER,
        resyncMaxMs: NEVER,
        ...times,
      },
    });
  /** Цикл в фоне; `stop` ждёт его конца. */
  const start = (times: Partial<FeedTimes> = {}) => {
    const halt = new AbortController();
    const done = loop(times).run(halt.signal);
    return {
      stop: () => {
        halt.abort();
        return done;
      },
    };
  };
  const levels = () => w.logged().map(([level]) => level);
  const place = () => progress.file.write({ cursor: null });
  return { ...w, progress, source, board, stages, loop, start, levels, place };
}

const fail = (error: Error) => () => Promise.reject(error);
/** Наборы поводов, отданные сверке; пустой набор — ничего. */
const needed = (need: {
  mock: { calls: [readonly ResyncReason[]][] };
}): (readonly ResyncReason[])[] =>
  need.mock.calls
    .map(([reasons]) => reasons)
    .filter((reasons) => reasons.length > 0);
const down = fail(new FeedError('unavailable', 'нет ответа'));
const misconfigured = fail(new FeedError('setup', 'нет журнала (404)'));

describe('PublisherLoop: конверт соседа', () => {
  test.each([
    ['запрос', { kind: 'request', requestId: 'r', generated: true }],
    ['событие', { kind: 'event', eventId: 'e' }],
    ['задание', { kind: 'job', job: 'j', runId: 'r' }],
  ] as const)('причина «%s» принята', async (_case, cause) => {
    const s = setup();
    await s.place();
    await s.send({ ...added('раз'), cause });

    await s.loop().drain(new AbortController().signal);

    expect(s.calls).toHaveLength(3);
  });

  test('проверка схемы бросила — пропуск, в логе только имя исключения', async () => {
    const Odd = EventDef.define('odd.thing', {
      made: {
        label: 'Сделано',
        description: 'Событие с проверкой, которая бросает.',
        exposed: true,
        payload: v.pipe(
          v.object({}),
          v.check(() => {
            throw new RangeError('слова человека');
          }),
        ),
      },
    });
    const s = setup({ modules: [contract('odd', 'thing', Odd)] });
    await s.place();
    await s.send({ ...added('раз'), name: 'odd.thing.made' });

    await s.loop().drain(new AbortController().signal);

    expect(s.logged()).toMatchObject([['error', { paths: ['RangeError'] }]]);
    expect(JSON.stringify(s.ctx.logs)).not.toContain('слова');
  });
});

describe('PublisherLoop: паузы', () => {
  test('next вырос — читает сразу, нет — ждёт', async () => {
    const s = setup();
    await s.place();
    // Незнакомые: важны страницы, а этапы писали бы в файл тысячу раз.
    const passing = () => ({ ...added('раз'), name: 'board.card.new' });
    await s.send(...Array.from({ length: 101 }, passing));
    const run = s.start();

    await until(() => s.source.asked.length === 3);
    await Bun.sleep(20);

    expect(s.source.asked).toHaveLength(3);
    await run.stop();
  });

  test.each([
    ['тот же конец', { kind: 'lost', head: { seq: 3, eventId: 'c' } }],
    ['пусто → пусто', { kind: 'lost', head: null }],
  ] as const)(
    'lost без конца (%s) — только с паузой, warn один',
    async (_c, page) => {
      const s = setup();
      await s.place();
      s.source.control.answer = () => Promise.resolve(page);
      const run = s.start();
      await Bun.sleep(30);

      expect(s.source.asked).toHaveLength(1);
      await run.stop();

      const again = s.start({ pollMs: 1 });
      await until(() => s.source.asked.length > 5);
      await again.stop();
      expect(s.levels()).toEqual(['warn', 'warn']);
      expect(s.progress.writes.length).toBeLessThanOrEqual(1);
    },
  );

  test('lost с выросшим номером — тоже с паузой', async () => {
    const s = setup();
    await s.place();
    let seq = 0;
    s.source.control.answer = () => {
      seq += 1;
      return Promise.resolve({ kind: 'lost', head: { seq, eventId: 'x' } });
    };
    const run = s.start();
    await Bun.sleep(30);

    expect(s.source.asked).toHaveLength(1);
    await run.stop();
  });

  test('lost после пришедшей страницы — новая полоса, warn снова', async () => {
    const s = setup();
    await s.progress.file.write({ cursor: { seq: 9, eventId: 'нет' } });
    const loop = s.loop();
    const drain = () => loop.drain(new AbortController().signal);
    const lost = () => Promise.resolve({ kind: 'lost', head: null } as const);

    for (const answer of [lost, lost, undefined, lost]) {
      s.source.control.answer = answer;
      await drain();
    }

    expect(s.levels()).toEqual(['warn', 'warn']);
  });

  test('издатель лежит — пауза своя, не опроса', async () => {
    const s = setup();
    s.source.control.answer = down;
    const slow = s.start({ pollMs: 1 });
    await Bun.sleep(30);
    expect(s.source.asked).toHaveLength(1);
    await slow.stop();

    const fast = s.start({ downMs: 1 });
    await until(() => s.source.asked.length > 5);
    await fast.stop();
  });
});

describe('PublisherLoop: пропажа издателя', () => {
  test('тысяча опросов выключенного — две записи: warn и info с длительностью', async () => {
    const s = setup();
    // Отказ через таймер: с нулевой паузой цикл иначе не отдаёт очередь.
    s.source.control.answer = () =>
      Bun.sleep(0).then(() => down()) as Promise<FeedPage>;
    const run = s.start({ downMs: 0 });
    await until(() => s.source.asked.length >= 1000);
    s.ctx.setNow(TEST_NOW + 5000);
    delete s.source.control.answer;
    await until(() => s.progress.writes.length > 0 || s.levels().length > 1);
    await run.stop();

    expect(s.logged()).toEqual([
      ['warn', { publisher: 'board', reason: 'нет ответа' }],
      ['info', { publisher: 'board', ms: 5000 }],
    ]);
  });

  test('unavailable и setup вперемежку — три записи', async () => {
    const s = setup();
    const loop = s.loop();
    const drain = async (answer: () => Promise<FeedPage>) => {
      s.source.control.answer = answer;
      await loop.drain(new AbortController().signal);
    };

    for (const answer of [down, misconfigured, down, misconfigured, down]) {
      await drain(answer);
    }
    delete s.source.control.answer;
    await loop.drain(new AbortController().signal);

    expect(s.levels()).toEqual(['warn', 'error', 'info']);
  });

  test('setup первой — error, дальше unavailable не пишет; новый перерыв — снова', async () => {
    const s = setup();
    const loop = s.loop();
    const drain = () => loop.drain(new AbortController().signal);

    for (let i = 0; i < 2; i++) {
      s.source.control.answer = misconfigured;
      await drain();
      s.source.control.answer = down;
      await drain();
      delete s.source.control.answer;
      await drain();
    }

    expect(s.levels()).toEqual(['error', 'info', 'error', 'info']);
  });

  test.each([
    ['отказ промиса', fail(new TypeError('слова человека'))],
    [
      'синхронный бросок',
      (): Promise<FeedPage> => {
        throw new TypeError('слова человека');
      },
    ],
  ])('чужое исключение read (%s) — warn без текста', async (_c, answer) => {
    const s = setup();
    s.source.control.answer = answer;

    await s.loop().drain(new AbortController().signal);

    expect(s.logged()).toEqual([
      ['warn', { publisher: 'board', reason: 'TypeError' }],
    ]);
    expect(JSON.stringify(s.ctx.logs)).not.toContain('слова');
  });

  test('не подключался из-за пропажи — сверка сразу и после подключения', async () => {
    const s = setup();
    const loop = s.loop();
    const drain = () => loop.drain(new AbortController().signal);
    s.source.control.answer = down;
    await drain();
    expect(s.board.resyncs.count).toBe(1);

    delete s.source.control.answer;
    await drain();

    expect(s.board.resyncs.count).toBe(2);
  });
});

describe('PublisherLoop: остановка', () => {
  test('в паузе — сразу', async () => {
    const s = setup();
    const run = s.start();
    await until(() => s.progress.writes.length === 1);

    await run.stop();
  });

  test('пока читается файл — запроса не будет', async () => {
    const s = setup();
    const held = gate();
    let reading = false;
    s.progress.read = async () => {
      reading = true;
      await held.opened;
      return undefined;
    };
    const run = s.start();
    await until(() => reading);

    const stop = run.stop();
    held.open();
    await stop;

    expect(s.source.asked).toHaveLength(0);
  });

  test.each([
    ['ответом', (end: () => void) => end()],
    ['отказом', (_end: () => void, reject: () => void) => reject()],
  ])('в запросе — не ждёт; поздний исход (%s) не виден', async (_c, late) => {
    const s = setup();
    await s.place();
    await s.send(added('раз'));
    let end = () => {};
    let reject = () => {};
    const page = await s.feed.read('school', null);
    s.source.control.answer = () =>
      new Promise((resolve, refuse) => {
        end = () => resolve(page);
        reject = () => refuse(new Error('поздно'));
      });
    const run = s.start();
    await until(() => s.source.asked.length === 1);

    await run.stop();
    late(end, reject);
    await Bun.sleep(10);

    expect(s.calls).toEqual([]);
    expect(s.progress.writes).toEqual([]);
    expect(s.ctx.logs).toEqual([]);
  });

  test('между этапами: идущий кончен и отмечен, следующий не начат', async () => {
    const s = setup();
    await s.place();
    await s.send(added('раз'), added('два'));
    const held = gate();
    s.behaviour.set('first', () => held.opened);
    const run = s.start();
    await until(() => s.calls.length === 1);

    let stopped = false;
    const stop = run.stop().then(() => {
      stopped = true;
    });
    await Bun.sleep(10);
    expect(stopped).toBe(false);
    held.open();
    await stop;

    expect(s.calls).toEqual(['first:раз']);
    expect(await s.progress.file.read()).toMatchObject({
      cursor: null,
      event: { stages: { 'base/first': { done: true } } },
    });
  });

  test('после последней реакции — подписчиков не зовёт, закладка на месте', async () => {
    const s = setup();
    await s.place();
    await s.send(added('раз'));
    const held = gate();
    s.behaviour.set('wide', () => held.opened);
    let delivered = 0;
    s.bus.deliver = async () => {
      delivered += 1;
    };
    const run = s.start();
    await until(() => s.calls.length === 3);

    const stop = run.stop();
    held.open();
    await stop;

    expect(delivered).toBe(0);
    expect(await s.progress.file.read()).toMatchObject({ cursor: null });
  });

  test('между событиями: кончено одно — второе не начато', async () => {
    const s = setup();
    await s.place();
    await s.send(added('раз'), { ...added('два'), name: 'board.card.new' });
    const held = gate();
    let delivering = false;
    s.bus.deliver = () => {
      delivering = true;
      return held.opened;
    };
    const run = s.start();
    await until(() => delivering);

    const stop = run.stop();
    held.open();
    await stop;

    expect(s.calls).toHaveLength(3);
    expect(await s.progress.file.read()).toMatchObject({ cursor: { seq: 1 } });
    expect(s.ctx.logs).toEqual([]);
  });

  test('сверку не ждёт', async () => {
    const s = setup({ resync: () => new Promise(() => {}) });
    await s.place();
    await s.send(added('раз'));
    const run = s.start();
    await until(() => s.source.asked.length === 1);
    await Bun.sleep(5);

    await run.stop();

    expect(s.calls).toEqual([]);
  });
});

describe('PublisherLoop: файл закладки', () => {
  /** Запись отметки «пройдена» — не «начата». */
  const done = (value: unknown) =>
    JSON.stringify(value).includes('"base/first":{"launches":1,"done":true}');

  test('отметка не записалась — следующий этап не начат; восстановилось — без повторов', async () => {
    const s = setup();
    await s.place();
    await s.send(added('раз'));
    let broken = true;
    s.progress.control.fail = (value) => broken && done(value);
    let attempts = 0;
    const write = s.progress.write.bind(s.progress);
    s.progress.write = (value) => {
      attempts += 1;
      return write(value);
    };
    const run = s.start({ downMs: 1 });
    await until(() => attempts > 5);

    expect(s.calls).toEqual(['first:раз']);
    expect(s.levels()).toEqual(['warn']);
    s.ctx.setNow(TEST_NOW + 100);
    broken = false;
    await until(() => s.calls.length === 3);
    await run.stop();

    expect(s.calls).toEqual(['first:раз', 'second:раз', 'wide:раз']);
    expect(s.levels()).toEqual(['warn', 'info']);
    expect(s.logged()[1]?.[1]).toEqual({ publisher: 'board', ms: 100 });
  });

  test('catchUp не ждёт: возврат, следующий вызов дописывает и не повторяет', async () => {
    const s = setup();
    await s.place();
    await s.send(added('раз'));
    s.progress.control.fail = done;
    const loop = s.loop();
    const drain = () => loop.drain(new AbortController().signal);

    await drain();
    await drain();
    expect(s.calls).toEqual(['first:раз']);
    expect(s.levels()).toEqual(['warn']);
    s.progress.control.fail = () => false;
    await drain();

    expect(s.calls).toEqual(['first:раз', 'second:раз', 'wide:раз']);
    expect(await s.progress.file.read()).toMatchObject({ cursor: { seq: 1 } });
  });

  test('место не записалось — следующий вызов дописывает и без событий', async () => {
    const s = setup();
    await s.send(added('старое'));
    s.progress.control.fail = () => true;
    const loop = s.loop();
    const drain = () => loop.drain(new AbortController().signal);
    await drain();
    s.progress.control.fail = () => false;

    await drain();

    expect(await s.progress.file.read()).toMatchObject({ cursor: { seq: 1 } });
  });

  test('остановка при идущем этапе и мёртвом диске — не ждёт повторов', async () => {
    const s = setup();
    await s.place();
    await s.send(added('раз'));
    const held = gate();
    s.behaviour.set('first', () => held.opened);
    s.progress.control.fail = done;
    const run = s.start();
    await until(() => s.calls.length === 1);

    const stop = run.stop();
    held.open();
    await stop;

    expect(s.calls).toEqual(['first:раз']);
  });

  test('остановка во время повторов записи — сразу', async () => {
    const s = setup();
    s.progress.control.fail = () => true;
    const run = s.start();
    await until(() => s.levels().length === 1);

    await run.stop();

    expect(s.board.resyncs.count).toBe(0);
  });

  test('не читается (не негодный) — не встаём на конец, а пробуем снова', async () => {
    const s = setup();
    await s.place();
    await s.send(added('раз'));
    let broken = true;
    const read = s.progress.read;
    s.progress.read = () =>
      broken ? Promise.reject(new Error('EACCES')) : read();
    const run = s.start({ downMs: 1 });
    await until(() => s.levels().length === 1);
    await Bun.sleep(10);

    expect(s.source.asked).toHaveLength(0);
    broken = false;
    await until(() => s.calls.length === 3);
    await run.stop();
    expect(s.levels()).toEqual(['warn', 'info']);
  });
});

describe('PublisherLoop: сверка', () => {
  test('зависшая — события ждут не дольше срока', async () => {
    const s = setup({ resync: () => new Promise(() => {}) });
    await s.place();
    await s.send(added('раз'));
    const started = Date.now();
    const run = s.start({ resyncWaitMs: 40 });

    await until(() => s.calls.length === 3);

    expect(Date.now() - started).toBeGreaterThanOrEqual(35);
    expect(s.logged()).toEqual([['warn', { publisher: 'board' }]]);
    await run.stop();
  });

  test('срок считается от начала сверки, а не от события', async () => {
    const s = setup({ resync: () => new Promise(() => {}) });
    await s.place();
    const loop = s.loop({ resyncWaitMs: 50 });
    const drain = () => loop.drain(new AbortController().signal);
    await drain();
    await s.send(added('раз'));
    using set = spyOn(globalThis, 'setTimeout');
    using slept = spyOn(Bun, 'sleep');

    await drain();

    // Новый срок не заведён: таймеры — только сроки этапов, пауз нет.
    const delays = set.mock.calls.map(([, ms]) => ms);
    expect(delays.filter((ms) => ms !== FEED_STAGE_MS)).toEqual([]);
    // `sleep(0)` — уступка хода у издателя заготовки.
    expect(slept.mock.calls.filter(([ms]) => ms !== 0)).toEqual([]);
    expect(s.calls).toHaveLength(3);
  });

  test('кончилась — события идут, не дожидаясь срока', async () => {
    const held = gate();
    const s = setup({
      resync: async () => {
        await held.opened;
        return ok();
      },
    });
    await s.place();
    await s.send(added('раз'));
    const run = s.start();
    await until(() => s.source.asked.length === 1);
    held.open();

    await until(() => s.calls.length === 3);
    await run.stop();
  });

  test('зависшая не держит опросы пустого журнала', async () => {
    const s = setup({ resync: () => new Promise(() => {}) });
    await s.place();
    const run = s.start({ pollMs: 1 });

    await until(() => s.source.asked.length > 3);
    await run.stop();
  });

  test('failed: 1 при запуске не задерживает следующее событие', async () => {
    const s = setup({
      resync: async () => ok({ processed: 0, failed: 1 }),
    });
    await s.place();
    const run = s.start({ pollMs: 1 });
    await until(() => s.levels().length === 1);
    await s.send(added('раз'));

    await until(() => s.calls.length === 3);
    await run.stop();
  });
});

test('первое подключение — повод start', async () => {
  using need = spyOn(Resync.prototype, 'need');
  const s = setup();

  await s.loop().drain(new AbortController().signal);

  expect(needed(need)).toEqual([['start']]);
});

test('первое подключение, а журнала нет — сверка сразу, и ещё одна после записи места', async () => {
  const s = setup();
  using need = spyOn(Resync.prototype, 'need');
  const loop = s.loop();
  const drain = () => loop.drain(new AbortController().signal);
  s.source.control.answer = misconfigured;

  await drain();
  await drain();
  expect(needed(need)).toEqual([['start']]);
  expect(s.progress.writes).toEqual([]);
  delete s.source.control.answer;
  await drain();

  expect(needed(need)).toEqual([['start'], ['returned']]);
  expect(s.progress.writes).toEqual([{ cursor: null }]);
});

test('поводы сверке: lost, returned, skipped; незнакомое имя — нет', async () => {
  using need = spyOn(Resync.prototype, 'need');
  const s = setup();
  const loop = s.loop();
  const reasons = async () => {
    need.mockClear();
    await loop.drain(new AbortController().signal);
    return needed(need).filter(([first]) => first !== 'start');
  };
  await s.progress.file.write({ cursor: { seq: 9, eventId: 'нет' } });
  expect(await reasons()).toEqual([['lost']]);

  s.source.control.answer = down;
  expect(await reasons()).toEqual([]);
  delete s.source.control.answer;
  expect(await reasons()).toEqual([['returned']]);

  s.source.control.answer = down;
  await reasons();
  s.source.control.answer = () => Promise.resolve({ kind: 'lost', head: null });
  expect(await reasons()).toEqual([['lost', 'returned']]);
  delete s.source.control.answer;

  await s.send({ ...added('раз'), name: 'board.card.new' });
  expect(await reasons()).toEqual([]);
  await s.send({ ...added('раз'), payload: {} });
  expect(await reasons()).toEqual([['skipped']]);
  await s.send({ ...added('раз'), eventId: '' });
  expect(await reasons()).toEqual([['skipped']]);
  s.behaviour.set('first', () => Promise.reject(new Error('сбой')));
  s.api.react = () => Promise.reject(new Error('сбой'));
  await s.send(added('два'));
  expect(await reasons()).toEqual([['skipped']]);
});

describe('PublisherLoop: неожиданный сбой', () => {
  const broken = () => {
    const s = setup();
    const reactionsTo = s.api.reactionsTo.bind(s.api);
    let failures = 1;
    s.api.reactionsTo = (name) => {
      if (failures-- > 0) throw new TypeError('слова человека');
      return reactionsTo(name);
    };
    return s;
  };

  test('цикл не умирает: error и новая попытка', async () => {
    const s = broken();
    await s.place();
    await s.send(added('раз'));
    const run = s.start({ downMs: 1 });

    // `info` — после шага целиком, позже последней реакции.
    await until(() => s.levels().length === 2);
    await run.stop();

    expect(s.calls).toHaveLength(3);
    expect(s.logged()).toMatchObject([
      ['error', { publisher: 'board', error: 'TypeError' }],
      ['info', { publisher: 'board' }],
    ]);
  });

  test('catchUp — отказ вызова', async () => {
    const s = broken();
    await s.place();
    await s.send(added('раз'));
    const reader = new FeedReader({
      app: 'school',
      api: s.api,
      context: s.app,
      feed: s.feed.bus,
      publishers: [s.board],
    });

    await expect(reader.catchUp()).rejects.toThrow(TypeError);
  });
});

test('stop во время catchUp: вызов кончается без исключения', async () => {
  const s = setup();
  s.source.control.answer = () => new Promise(() => {});
  const reader = new FeedReader({
    app: 'school',
    api: s.api,
    context: s.app,
    feed: s.feed.bus,
    publishers: [s.board],
  });
  const caught = reader.catchUp();
  await until(() => s.source.asked.length === 1);

  await reader.stop();

  await expect(caught).resolves.toBeUndefined();
});

describe('PublisherLoop: поводы сверке и повторы в странице', () => {
  const drainOf = (loop: PublisherLoop) => () =>
    loop.drain(new AbortController().signal);

  test('повод start — один раз за запуск, сколько бы ни было опросов', async () => {
    using need = spyOn(Resync.prototype, 'need');
    const s = setup();
    const drain = drainOf(s.loop());

    for (let i = 0; i < 3; i++) await drain();

    expect(needed(need)).toEqual([['start']]);
  });

  test.each([
    ['start', undefined, []],
    ['lost', { seq: 9, eventId: 'нет' }, ['start']],
  ] as const)(
    'повод %s не теряется, если закладка не записалась, и идёт после записи',
    async (reason, cursor, before) => {
      const s = setup();
      if (cursor) await s.progress.file.write({ cursor });
      using need = spyOn(Resync.prototype, 'need');
      const reasons = () => needed(need).flat();
      s.progress.control.fail = () => true;
      const drain = drainOf(s.loop());

      await drain();
      expect(reasons()).toEqual([...before]);
      s.progress.control.fail = () => false;
      await drain();

      expect(reasons()).toEqual([...before, reason]);
    },
  );

  test('повод returned не теряется при сбое записи', async () => {
    using need = spyOn(Resync.prototype, 'need');
    const s = setup();
    await s.progress.file.write({ cursor: { seq: 9, eventId: 'нет' } });
    const drain = drainOf(s.loop());
    s.source.control.answer = down;
    await drain();
    delete s.source.control.answer;
    s.progress.control.fail = () => true;
    await drain();
    s.progress.control.fail = () => false;
    await drain();

    expect(needed(need).flat()).toEqual(['start', 'lost', 'returned']);
  });

  test('номер не больше закладки — молча пропущен, закладка не идёт назад', async () => {
    const s = setup();
    const envelope = added('раз');
    await s.progress.file.write({ cursor: { seq: 5, eventId: 'e' } });
    s.source.control.answer = (after) =>
      Promise.resolve({
        kind: 'page',
        events: [
          { seq: 4, envelope },
          { seq: 5, envelope },
          { seq: 6, envelope: added('два') },
        ],
        next: after?.seq === 5 ? { seq: 6, eventId: 'f' } : (after ?? null),
      });

    await s.loop().drain(new AbortController().signal);

    expect(s.calls).toEqual(['first:два', 'second:два', 'wide:два']);
    expect(await s.progress.file.read()).toMatchObject({ cursor: { seq: 6 } });
    expect(s.ctx.logs).toEqual([]);
  });
});

test('stop во время catchUp с зависшей сверкой — сразу', async () => {
  const s = setup({ resync: () => new Promise(() => {}) });
  const halt = new AbortController();
  const caught = s.loop().drain(halt.signal);
  await until(() => s.progress.writes.length === 1);
  await Bun.sleep(5);

  halt.abort();

  await caught;
});

describe('PublisherLoop: поводы набором и ожидание перед событием', () => {
  test('две пропущенные реакции одного события — один набор, после закладки на него', async () => {
    const s = setup();
    await s.place();
    await s.send(added('раз'));
    s.api.react = () => Promise.reject(new Error('сбой'));
    const atNeed: unknown[] = [];
    using _need = spyOn(Resync.prototype, 'need').mockImplementation(
      (reasons) => {
        if (reasons.includes('skipped')) {
          atNeed.push([reasons, s.progress.writes.at(-1)]);
        }
      },
    );

    await s.loop().drain(new AbortController().signal);

    expect(atNeed).toMatchObject([[['skipped'], { cursor: { seq: 1 } }]]);
    expect(atNeed[0]).not.toHaveProperty('1.event');
  });

  test.each([
    ['поля не по схеме', { payload: {} }],
    ['не конверт', { eventId: '' }],
  ])(
    'пропуск первого события страницы (%s) — второе ждёт сверку',
    async (_c, spoil) => {
      const held = gate();
      let runs = 0;
      const s = setup({
        resync: async () => {
          runs += 1;
          if (runs === 2) await held.opened;
          return ok();
        },
      });
      await s.place();
      await s.send({ ...added('раз'), ...spoil }, added('два'));

      const caught = s.loop().drain(new AbortController().signal);
      await until(() => runs === 2);
      await Bun.sleep(20);

      expect(s.calls).toEqual([]);
      held.open();
      await caught;
      expect(s.calls).toEqual(['first:два', 'second:два', 'wide:два']);
    },
  );

  test('событие, записанное во время первой сверки, доходит', async () => {
    const s = setup();
    const resync = async () => {
      await s.send(added('раз'));
      return ok();
    };
    const loop = new PublisherLoop({
      app: 'school',
      feed: s.feed.bus,
      publisher: { ...s.board, resync },
      stages: s.stages,
      logger: s.app.logger,
      clock: s.app.clock,
    });

    await loop.drain(new AbortController().signal);
    await loop.drain(new AbortController().signal);

    expect(s.calls).toEqual(['first:раз', 'second:раз', 'wide:раз']);
  });
});

describe('PublisherLoop: сбой цикла и конец вызова', () => {
  const shapeless = () =>
    Promise.resolve({ kind: 'page' } as unknown as FeedPage);

  test('сто опросов со страницей не той формы — один error; исправилась — info', async () => {
    const s = setup();
    await s.place();
    await s.send(added('раз'));
    s.source.control.answer = shapeless;
    const run = s.start({ downMs: 0 });
    await until(() => s.source.asked.length >= 100);
    expect(s.levels()).toEqual(['error']);
    s.ctx.setNow(TEST_NOW + 300);
    delete s.source.control.answer;

    await until(() => s.levels().length === 2);
    await run.stop();

    expect(s.calls).toHaveLength(3);
    expect(s.logged()).toEqual([
      ['error', { publisher: 'board', error: 'TypeError' }],
      ['info', { publisher: 'board', ms: 300 }],
    ]);
  });

  test('удачный шаг с lost тоже кончает полосу сбоев', async () => {
    const s = setup();
    await s.place();
    s.source.control.answer = shapeless;
    const run = s.start({ downMs: 0 });
    await until(() => s.levels().length === 1);

    s.source.control.answer = () =>
      Promise.resolve({ kind: 'lost', head: null });
    await until(() => s.levels().length === 3);
    await run.stop();

    expect(s.levels()).toEqual(['error', 'warn', 'info']);
  });

  test.each(['run', 'drain'] as const)(
    'конец %s, в том числе по сбою, снимает вызов сверки',
    async (way) => {
      using leave = spyOn(Resync.prototype, 'leave');
      const s = setup();
      await s.place();
      s.source.control.answer = shapeless;

      if (way === 'run') {
        const run = s.start();
        await until(() => s.levels().length === 1);
        await Bun.sleep(10);
        // После сбоя — пауза, а не опрос без передышки.
        expect(s.source.asked).toHaveLength(1);
        await run.stop();
      } else {
        const caught = s.loop().drain(new AbortController().signal);
        await expect(caught).rejects.toThrow(TypeError);
      }

      expect(leave).toHaveBeenCalledTimes(1);
    },
  );
});
