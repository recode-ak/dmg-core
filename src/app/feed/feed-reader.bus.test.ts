// Читатель на шине: один адрес на приложение, у каждого издателя свой цикл.
import { describe, expect, spyOn, test } from 'bun:test';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { ok } from '#core/kernel/result/result';
import { TEST_NOW } from '#core/testing/app-context';
import { MemoryLogger } from '#core/testing/memory-logger';
import { useTempDir } from '#core/testing/temp-dir';
import { testEnvelope } from '#core/testing/test-envelope';
import type { EventEnvelope } from '../events/event-envelope';
import { Bookmark } from './bookmark';
import { EventStages } from './event-stages';
import type {
  Feed,
  FeedCursor,
  FeedPage,
  FeedSource,
  Outgoing,
  Publisher,
} from './feed.types';
import { FeedError } from './feed-error';
import { FeedReader } from './feed-reader';
import {
  added,
  BoardModuleDef,
  CardEvents,
  gate,
  PeopleModuleDef,
  PersonEvents,
  publisher,
  spied,
  until,
  watched,
  world,
} from './feed-reader.test-kit';
import { FeedSender } from './feed-sender';
import { MemoryFeed } from './memory-feed';
import { type FeedTimes, PublisherLoop } from './publisher-loop';
import { Resync, type ResyncReason } from './resync';
import { route } from './route';

const dir = useTempDir();

/** Паузы, которых тест не дождётся: сработает лишь названная. */
const NEVER = 3_600_000;

const done = () => Promise.resolve(ok());

const joined = (title: string) => testEnvelope(PersonEvents.joined, { title });

function setup() {
  const w = world({ people: true });
  const bus = new MemoryFeed({
    clock: w.app.clock,
    alive: ['board', 'people'],
  });
  const stages = new EventStages({
    api: w.api,
    bus: w.bus,
    logger: w.app.logger,
    times: { stageMs: NEVER, retryMs: [1, 1] },
  });
  const file = (name: string) => watched(dir().file(`${name}.json`));
  /** Издатель поверх `source` (по умолчанию — шина) со своей закладкой. */
  const member = (
    name: 'board' | 'people',
    source: FeedSource = bus.from(name),
    overrides: Partial<Publisher> = {},
  ) => {
    const progress = file(name);
    const asked = spied(source);
    const value = publisher(asked, progress, {
      name,
      modules: [name === 'board' ? BoardModuleDef : PeopleModuleDef],
      ...overrides,
    });
    return Object.assign(value, { progress, asked });
  };
  const loop = (spec: Publisher, times: Partial<FeedTimes> = {}) =>
    new PublisherLoop({
      app: 'school',
      publisher: spec,
      stages,
      logger: w.app.logger,
      clock: w.app.clock,
      times: {
        pollMs: 1,
        downMs: 1,
        resyncWaitMs: NEVER,
        resyncMs: 0,
        resyncMaxMs: NEVER,
        ...times,
      },
    });
  /** Циклы в фоне; `stop` ждёт их конца. */
  const start = (...loops: PublisherLoop[]) => {
    const halt = new AbortController();
    const done = Promise.all(loops.map((one) => one.run(halt.signal)));
    return {
      stop: async () => {
        halt.abort();
        await done;
      },
    };
  };
  const reader = (spec: {
    publishers: readonly Publisher[];
    feed?: Feed;
    app?: string;
  }) => new FeedReader({ app: 'school', api: w.api, context: w.app, ...spec });
  return { ...w, feed: w.feed, shared: bus, member, loop, start, reader };
}

/** Лента с отметкой издателя, которой правит тест. */
function signed(feed: FeedSource) {
  const state: {
    run: string;
    mark: number;
    ticks: boolean;
    down?: Error;
    fails: number;
  } = {
    run: 'run-1',
    mark: 1,
    /** Отметка растёт с каждым чтением: издатель жив. */
    ticks: false,
    /** Столько следующих чтений откажут. */
    fails: 0,
  };
  return {
    state,
    async read(app: string, after?: FeedCursor | null): Promise<FeedPage> {
      await Bun.sleep(0);
      if (state.down !== undefined) throw state.down;
      if (state.fails > 0) {
        state.fails -= 1;
        throw new FeedError('unavailable', 'обрыв');
      }
      if (state.ticks) state.mark += 1;
      const page = await feed.read(app, after);
      return { ...page, publisher: { run: state.run, mark: state.mark } };
    },
  };
}

/** Наборы поводов, отданные сверке; пустой набор — ничего. */
const needed = (need: {
  mock: { calls: [readonly ResyncReason[]][] };
}): (readonly ResyncReason[])[] =>
  need.mock.calls
    .map(([reasons]) => [...reasons].sort())
    .filter((reasons) => reasons.length > 0);

/** Что издатель дал объявить без `source`. */
const bare = (name: 'board' | 'people'): Publisher => ({
  name,
  modules: [name === 'board' ? BoardModuleDef : PeopleModuleDef],
  progress: watched(dir().file(`${name}.json`)),
  resync: async () => ({ ok: true, value: undefined }),
});

describe('FeedReader: сборка на шине', () => {
  test.each([
    [
      'имя издателя равно приложению',
      (s: ReturnType<typeof setup>) =>
        s.reader({ feed: s.shared, app: 'board', publishers: [bare('board')] }),
      'FeedReader: издатель board — это само приложение',
    ],
    [
      'шина не названа ни у издателя, ни у читателя',
      (s: ReturnType<typeof setup>) =>
        s.reader({ publishers: [bare('board')] }),
      'FeedReader: издатель board: шина не названа',
    ],
  ] as const)('%s', (_case, build, message) => {
    const s = setup();

    expect(() => build(s)).toThrow(message);
  });

  test('без source и feed у издателя типы принимают, лишний ключ — нет', () => {
    const s = setup();
    const loose: Publisher = bare('board');
    // @ts-expect-error лишний ключ объявления издателя
    const extra: Publisher = { ...bare('people'), extra: 1 };

    expect(() =>
      s.reader({ feed: s.shared, publishers: [loose, extra] }),
    ).not.toThrow();
  });
});

describe('FeedReader: издатели на одной шине', () => {
  test('события обоих доходят, своё и чужому адресованное — нет', async () => {
    const s = setup();
    const board = s.member('board');
    const people = s.member('people');
    const reader = s.reader({ publishers: [board, people] });
    await reader.catchUp();

    const one = added('раз');
    const two = joined('Ада');
    await s.shared.put('board', one);
    await s.shared.put('people', two);
    await s.shared.put('board', added('чужое'), { app: 'другие' });
    await s.shared.send('school', {
      run: 'сам',
      events: [{ from: 'school', envelope: added('своё'), to: 'all' }],
    });
    await reader.catchUp();

    expect([...s.calls].sort()).toEqual(
      ['first:раз', 'hello:Ада', 'second:раз', 'wide:раз'].sort(),
    );
    // Закладки свои: этапы каждого события — в файле его издателя.
    const stages = (writes: unknown[]) => JSON.stringify(writes);
    expect(stages(board.progress.writes)).toContain(one.eventId);
    expect(stages(board.progress.writes)).not.toContain(`"${two.eventId}"`);
    expect(stages(people.progress.writes)).toContain(two.eventId);
  });

  test('издатель со своим feed читается из него', async () => {
    const s = setup();
    const own = new MemoryFeed({ clock: s.app.clock, alive: ['people'] });
    const reader = s.reader({
      feed: s.shared,
      publishers: [bare('board'), { ...bare('people'), feed: own }],
    });
    await reader.catchUp();

    await s.shared.put('people', joined('с шины читателя'));
    await own.put('people', joined('из своей'));
    await s.shared.put('board', added('раз'));
    await reader.catchUp();

    expect(s.calls).toContain('hello:из своей');
    expect(s.calls).not.toContain('hello:с шины читателя');
    expect(s.calls).toContain('first:раз');
  });

  test('source издателя важнее шины читателя', async () => {
    const s = setup();
    const own = s.member('board', s.feed);
    const reader = s.reader({ feed: s.shared, publishers: [own] });
    await reader.catchUp();

    await s.shared.put('board', added('с шины'));
    await s.send(added('из ленты'));
    await reader.catchUp();

    expect(s.calls).toContain('first:из ленты');
    expect(s.calls).not.toContain('first:с шины');
  });

  test('один молчит — другой идёт, одна запись; вернулся — одна сверка и событие', async () => {
    const s = setup();
    const board = s.member('board');
    const people = s.member('people');
    const reader = s.reader({ publishers: [board, people] });
    await reader.catchUp();
    const [wereBoard, werePeople] = [board.resyncs.count, people.resyncs.count];
    const run = s.start(s.loop(board), s.loop(people));
    await until(() => board.resyncs.count === wereBoard + 1);

    s.shared.silence('board');
    await s.shared.put('people', joined('Ада'));
    await until(() => s.calls.includes('hello:Ада'));
    const asked = board.asked.asked.length;
    await until(() => board.asked.asked.length > asked + 3);
    await s.shared.put('board', added('раз'));
    await until(() => s.calls.includes('wide:раз'));
    await run.stop();

    expect(s.logged()).toEqual([
      ['warn', { publisher: 'board', reason: 'молчит' }],
      ['info', { publisher: 'board', ms: 0 }],
    ]);
    expect(s.ctx.logs.map((l) => l.message)).toEqual([
      'События издателя board не приходят: молчит',
      'События издателя board снова приходят',
    ]);
    expect(board.resyncs.count).toBe(wereBoard + 2);
    expect(people.resyncs.count).toBe(werePeople + 1);
  });
});

describe('FeedReader: новый запуск издателя', () => {
  /** Издатель с управляемой отметкой. */
  function watching() {
    const s = setup();
    const source = signed(s.feed);
    const board = s.member('board', source);
    const place = () => board.progress.file.write({ cursor: null });
    const loop = s.loop(board);
    const drain = () => loop.drain(new AbortController().signal);
    return { ...s, source, board, place, drain };
  }

  test('первый увиденный запуск — не повод', async () => {
    using need = spyOn(Resync.prototype, 'need');
    const s = watching();

    await s.drain();

    expect(needed(need)).toEqual([['start']]);
  });

  test('новый запуск без пропажи — один returned', async () => {
    using need = spyOn(Resync.prototype, 'need');
    const s = watching();
    await s.place();
    await s.drain();
    need.mockClear();

    s.source.state.run = 'run-2';
    await s.drain();
    await s.drain();

    expect(needed(need)).toEqual([['returned']]);
  });

  test('отметка растёт, запуск прежний — повода нет', async () => {
    using need = spyOn(Resync.prototype, 'need');
    const s = watching();
    await s.place();
    await s.drain();
    need.mockClear();

    s.source.state.mark = 9;
    await s.drain();

    expect(needed(need)).toEqual([]);
  });

  test('пропажа вместе с новым запуском — один повод', async () => {
    using need = spyOn(Resync.prototype, 'need');
    const s = watching();
    await s.place();
    await s.drain();
    s.source.state.down = new FeedError('unavailable', 'молчит');
    await s.drain();
    need.mockClear();

    s.source.state.down = undefined;
    s.source.state.run = 'run-2';
    await s.drain();

    expect(needed(need)).toEqual([['returned']]);
  });

  test('новый запуск на lost — lost и returned разом', async () => {
    using need = spyOn(Resync.prototype, 'need');
    const s = watching();
    await s.place();
    await s.drain();
    need.mockClear();

    s.board.asked.control.answer = () =>
      Promise.resolve({
        kind: 'lost',
        head: null,
        publisher: { run: 'run-2', mark: 1 },
      });
    await s.drain();

    expect(needed(need)).toEqual([['lost', 'returned']]);
  });
});

/** Временный отказ реакции: повторы, затем вопрос издателю. */
const temporary = () => Promise.resolve(CoreErrors.SERVER_INTERNAL.err());

/** Издатель с управляемой отметкой и реакция, которой правит тест. */
function sick(overrides: Partial<Publisher> = {}) {
  const s = setup();
  const source = signed(s.feed);
  const board = s.member('board', source, overrides);
  const halt = new AbortController();
  /** Цикл издателя в фоне, событие уже в ленте. */
  const begin = async (times: Partial<FeedTimes> = {}) => {
    await board.progress.file.write({ cursor: null });
    await s.send(added('раз'));
    return s.start(s.loop(board, times));
  };
  const drain = async () => {
    await board.progress.file.write({ cursor: null });
    await s.send(added('раз'));
    await s.loop(board, { pollMs: NEVER }).drain(halt.signal);
  };
  const count = (reaction: string) =>
    s.calls.filter((call) => call === `${reaction}:раз`).length;
  /** Вопросы отметки: чтения без закладки. */
  const asks = () =>
    board.asked.asked.filter((after) => after === undefined).length;
  const errors = () => s.logged().filter(([level]) => level === 'error');
  const stored = () => board.progress.file.read();
  return { ...s, source, board, begin, drain, count, asks, errors, stored };
}

describe('FeedReader: пропуск реакции', () => {
  test('отметка сменилась лишь раз — ни пропуска, ни попытки; дважды — один error', async () => {
    const s = sick();
    s.behaviour.set('first', temporary);
    const run = await s.begin();
    await until(() => s.asks() >= 5);

    expect(s.count('first')).toBe(3);
    expect(s.errors()).toEqual([]);
    // Эту издатель мог послать до смерти, а шина — записать после.
    s.source.state.mark += 1;
    const asked = s.asks();
    await until(() => s.asks() >= asked + 5);
    expect(s.count('first')).toBe(3);
    expect(s.errors()).toEqual([]);

    s.source.state.mark += 1;
    await until(() => s.count('wide') === 1);
    await run.stop();

    expect(s.count('first')).toBe(3);
    expect(s.errors()).toMatchObject([
      ['error', { reaction: 'base/first', error: 'SERVER_INTERNAL' }],
    ]);
  });

  test('отметка выросла во время попытки и замерла — пропуска нет', async () => {
    const s = sick();
    s.behaviour.set('first', () => {
      s.source.state.mark += 1;
      return temporary();
    });
    const run = await s.begin();
    await until(() => s.asks() >= 5);
    await run.stop();

    expect(s.count('first')).toBe(3);
    expect(s.errors()).toEqual([]);
  });

  test('новый запуск устоял — сверка и повторы с начала: удалось — пропуска нет', async () => {
    const s = sick();
    const resyncs: number[] = [];
    s.behaviour.set('first', () => {
      resyncs.push(s.board.resyncs.count);
      return s.count('first') < 6 ? temporary() : done();
    });
    const run = await s.begin();
    await until(() => s.asks() >= 2);
    s.source.state.run = 'run-2';
    s.source.state.ticks = true;
    await until(() => s.count('wide') === 1);
    await run.stop();

    expect(resyncs).toEqual([1, 1, 1, 2, 2, 2]);
    expect(s.errors()).toEqual([]);
  });

  test('новый запуск ещё не устоял — попытки нет', async () => {
    const s = sick();
    s.behaviour.set('first', temporary);
    const run = await s.begin();
    await until(() => s.asks() >= 2);

    // Падает по кругу: каждый запуск успевает отметиться дважды — раз сменив.
    for (let n = 2; n < 12; n++) {
      s.source.state.run = `run-${n}`;
      for (const _ of [1, 2]) {
        s.source.state.mark += 1;
        const asked = s.asks();
        await until(() => s.asks() >= asked + 2);
      }
    }
    await run.stop();

    expect(s.count('first')).toBe(3);
    expect(s.errors()).toEqual([]);
  });

  test('новый запуск устоял, снова отказ при нём — пропуск', async () => {
    const s = sick();
    s.behaviour.set('first', temporary);
    const run = await s.begin();
    await until(() => s.asks() >= 2);
    s.source.state.run = 'run-2';
    s.source.state.ticks = true;
    await until(() => s.count('wide') === 1);
    await run.stop();

    expect(s.count('first')).toBe(6);
    expect(s.errors()).toMatchObject([['error', { error: 'SERVER_INTERNAL' }]]);
  });

  test.each([
    [
      'поднялся быстро',
      (state: ReturnType<typeof signed>['state']) => {
        state.run += '+';
      },
    ],
    [
      'пропал и вернулся',
      (state: ReturnType<typeof signed>['state']) => {
        state.fails = 1;
      },
    ],
  ])(
    'реакция роняет издателя (%s) — после пяти раз пропуск, следующее событие идёт',
    async (_case, fell) => {
      const s = sick();
      s.source.state.ticks = true;
      s.behaviour.set('first', (e) => {
        if ((e.payload as { title: string }).title !== 'раз') return done();
        if (s.count('first') % 3 === 0) fell(s.source.state);
        return temporary();
      });
      const run = await s.begin();
      await s.send(added('два'));
      await until(() => s.calls.includes('wide:два'));
      await run.stop();

      expect(s.count('first')).toBe(15);
      expect(s.count('wide')).toBe(1);
      expect(s.errors()).toMatchObject([
        ['error', { error: 'издатель упал на событии 5 раз: SERVER_INTERNAL' }],
      ]);
    },
  );

  test('остановка — не падение издателя: после четырёх падений пропуска нет', async () => {
    const s = sick();
    s.source.state.ticks = true;
    s.behaviour.set('first', () => {
      const n = s.count('first');
      if (n === 15) s.source.state.ticks = false;
      else if (n % 3 === 0) s.source.state.run += '+';
      return temporary();
    });
    const run = await s.begin();
    await until(() => s.count('first') === 15);
    const asked = s.asks();
    await until(() => s.asks() >= asked + 2);

    await run.stop();

    expect(s.errors()).toEqual([]);
    expect(await s.stored()).toMatchObject({
      cursor: null,
      event: { stages: { 'base/first': { launches: 0, done: false } } },
    });
  });

  test('издатель перезапущен — повторы ждут конца сверки', async () => {
    const held = gate();
    let resyncs = 0;
    const s = sick({
      resync: async () => {
        resyncs += 1;
        if (resyncs === 2) await held.opened;
        return ok();
      },
    });
    s.behaviour.set('first', () =>
      s.count('first') < 4 ? temporary() : done(),
    );
    const run = await s.begin();
    await until(() => s.asks() >= 2);
    s.source.state.run = 'run-2';
    s.source.state.ticks = true;
    await until(() => resyncs === 2);
    await Bun.sleep(20);
    expect(s.count('first')).toBe(3);

    held.open();
    await until(() => s.count('wide') === 1);
    await run.stop();
  });

  test('счёт падений — у каждого события свой', async () => {
    const s = sick();
    s.source.state.ticks = true;
    // На каждом из трёх событий — три падения, затем успех.
    const tries = new Map<string, number>();
    s.behaviour.set('first', (e) => {
      const { title } = e.payload as { title: string };
      const n = (tries.get(title) ?? 0) + 1;
      tries.set(title, n);
      if (n > 9) return done();
      if (n % 3 === 0) s.source.state.run += '+';
      return temporary();
    });
    const run = await s.begin();
    await s.send(added('два'), added('три'));
    await until(() => s.calls.includes('wide:три'));
    await run.stop();

    expect([...tries.values()]).toEqual([10, 10, 10]);
    expect(s.errors()).toEqual([]);
  });

  test.each([
    ['отказ шины', new FeedError('unavailable', 'молчит')],
    ['чужое исключение', new TypeError('слова человека')],
  ])(
    'пропал после попытки (%s) — ждёт его: сверка, тот же этап',
    async (_case, lost) => {
      const s = sick();
      const atLast: { resyncs: number; stored: unknown }[] = [];
      s.behaviour.set('second', async () => {
        const n = s.count('second');
        if (n === 3) s.source.state.down = lost;
        if (n < 4) return temporary();
        atLast.push({
          resyncs: s.board.resyncs.count,
          stored: await s.stored(),
        });
        return done();
      });
      const run = await s.begin();
      await until(() => s.ctx.logs.some((l) => l.level === 'warn'));

      expect(await s.stored()).toMatchObject({
        cursor: null,
        event: {
          stages: {
            'base/first': { done: true },
            'base/second': { launches: 0, done: false },
          },
        },
      });
      s.source.state.down = undefined;
      await until(() => s.count('wide') === 1);
      await run.stop();

      expect([s.count('first'), s.count('second')]).toEqual([1, 4]);
      expect(atLast).toMatchObject([
        {
          resyncs: 2,
          stored: { event: { stages: { 'base/second': { launches: 1 } } } },
        },
      ]);
      expect(s.errors()).toEqual([]);
    },
  );

  test('пропал лишь на вопрос отметки — всё равно перерыв и сверка', async () => {
    const s = sick();
    s.behaviour.set('first', () => {
      const n = s.count('first');
      // Один отказ: к следующему чтению издатель уже на связи.
      if (n === 3) s.source.state.fails = 1;
      return n < 4 ? temporary() : done();
    });

    const run = await s.begin();
    await until(() => s.count('wide') === 1);
    await run.stop();

    expect(s.logged().map(([level]) => level)).toEqual(['warn', 'info']);
    expect(s.board.resyncs.count).toBe(2);
  });

  test('остановка в ожидании отметки — сразу, счёт прежний', async () => {
    const s = sick();
    s.behaviour.set('first', temporary);
    const run = await s.begin({ pollMs: NEVER });
    await until(() => s.asks() === 1);
    await Bun.sleep(5);

    // Между вопросами — пауза опроса.
    expect(s.asks()).toBe(1);
    await run.stop();

    expect(await s.stored()).toMatchObject({
      cursor: null,
      event: { stages: { 'base/first': { launches: 0, done: false } } },
    });
    // Остановка — не пропажа издателя.
    expect(s.logged()).toEqual([]);
  });

  test('catchUp смены отметки не ждёт: тот же запуск — пропуск', async () => {
    const s = sick();
    s.behaviour.set('first', temporary);

    await s.drain();

    expect([s.count('first'), s.asks()]).toEqual([3, 1]);
    expect(s.errors()).toHaveLength(1);
  });

  test('отказ постоянный — пропуск без вопросов издателю', async () => {
    const s = sick();
    const react = s.api.react.bind(s.api);
    s.api.react = (reaction, envelope) =>
      reaction.name === 'first'
        ? Promise.reject(new RangeError('слова'))
        : react(reaction, envelope);

    await s.drain();

    expect(s.asks()).toBe(0);
    expect(s.errors()).toHaveLength(1);
  });

  test('страница без publisher — пропуск без вопросов', async () => {
    const s = sick();
    const plain = s.member('board', s.feed);
    s.behaviour.set('first', temporary);
    await plain.progress.file.write({ cursor: null });
    await s.send(added('раз'));

    await s.loop(plain).drain(new AbortController().signal);

    expect(plain.asked.asked.filter((after) => after === undefined)).toEqual(
      [],
    );
    expect(s.errors()).toHaveLength(1);
  });

  test('ждущая отметки реакция не держит этапы и события соседа', async () => {
    const s = sick();
    const people = s.member('people');
    await people.progress.file.write({ cursor: null });
    s.behaviour.set('first', temporary);
    // Этап, однажды не переживший процесс, идёт один: замок — исключительный.
    const event = added('раз');
    await s.board.progress.file.write({
      cursor: null,
      event: {
        eventId: event.eventId,
        stages: { 'base/first': { launches: 1, done: false } },
      },
    });
    await s.send(event);
    const run = s.start(s.loop(s.board));
    const other = s.start(s.loop(people));
    await until(() => s.asks() >= 2);

    await s.shared.put('people', joined('Ада'));
    await until(() => s.calls.includes('hello:Ада'));

    expect(s.count('wide')).toBe(0);
    await run.stop();
    await other.stop();
  });
});

describe('FeedReader: место мимо чужих событий', () => {
  /** Цикл, которому идут только чужие события; место — пустая лента. */
  async function passing() {
    const s = setup();
    const board = s.member('board', s.feed);
    await board.progress.file.write({ cursor: null });
    let seq = 0;
    /** Чужое событие в ленте; ждёт, пока цикл его пройдёт. */
    const foreign = async () => {
      await s.feed.append([
        { envelope: added('чужое'), to: { app: 'другие' } },
      ]);
      seq += 1;
      const passed = seq;
      await until(() => board.asked.asked.some((a) => a?.seq === passed));
    };
    const written = () => board.progress.writes.length;
    const stored = () => board.progress.file.read();
    const run = s.start(s.loop(board));
    return { ...s, board, foreign, written, stored, run };
  }

  test('десять сдвигов за минуту — одна запись; прошла минута — следующая', async () => {
    const s = await passing();
    for (let i = 0; i < 10; i++) await s.foreign();

    expect(s.written()).toBe(1);
    expect(await s.stored()).toMatchObject({ cursor: { seq: 1 } });

    s.ctx.setNow(TEST_NOW + 60_000);
    await until(() => s.written() === 2);
    expect(s.board.progress.writes[1]).toMatchObject({ cursor: { seq: 10 } });
    await s.run.stop();
    expect(s.written()).toBe(2);
  });

  test('минуты ещё нет — сдвиг не пишется', async () => {
    const s = await passing();
    await s.foreign();
    await s.foreign();
    s.ctx.setNow(TEST_NOW + 59_999);
    await s.foreign();

    expect(s.written()).toBe(1);
    await s.run.stop();
  });

  test('часы назад — сдвиг пишется, а не ждёт', async () => {
    const s = await passing();
    await s.foreign();
    await s.foreign();
    s.ctx.setNow(TEST_NOW - 3_600_000);

    await until(() => s.written() === 2);
    await s.run.stop();
    expect(await s.stored()).toMatchObject({ cursor: { seq: 2 } });
  });

  test('событие издателя уносит сдвиг в файл', async () => {
    const s = await passing();
    await s.foreign();
    await s.foreign();
    await s.send(added('раз'));
    await until(() => s.calls.includes('wide:раз'));

    expect(s.board.progress.writes[1]).toMatchObject({
      cursor: { seq: 2 },
      event: {},
    });
    await s.run.stop();
  });

  test('чужое на странице вслед за своим — место отложено', async () => {
    const s = setup();
    const board = s.member('board', s.feed);
    await board.progress.file.write({ cursor: null });
    await s.feed.append([
      { envelope: added('раз'), to: 'all' },
      { envelope: added('чужое'), to: { app: 'другие' } },
    ]);
    const run = s.start(s.loop(board));
    await until(() => board.asked.asked.some((after) => after?.seq === 2));

    expect(board.progress.writes.at(-1)).toMatchObject({ cursor: { seq: 1 } });
    await run.stop();
  });

  test('место после не-конверта — в файл сразу', async () => {
    const s = await passing();
    await s.foreign();
    await s.send({ ...added('раз'), eventId: '' });

    await until(() => s.written() === 2);

    expect(s.board.progress.writes[1]).toMatchObject({ cursor: { seq: 2 } });
    await s.run.stop();
  });

  test('остановка дописывает сдвиг', async () => {
    const s = await passing();
    await s.foreign();
    await s.foreign();

    await s.run.stop();

    expect(await s.stored()).toMatchObject({ cursor: { seq: 2 } });
    expect(s.written()).toBe(2);
  });

  test('диск мёртв при остановке — warn, остановка не ждёт', async () => {
    const s = await passing();
    await s.foreign();
    await s.foreign();
    let tries = 0;
    s.board.progress.control.fail = () => {
      tries += 1;
      return true;
    };

    await s.run.stop();

    expect(tries).toBe(1);
    expect(s.logged()).toEqual([
      ['warn', { publisher: 'board', reason: 'диск полон' }],
    ]);
  });

  test('сдвиг забывает начатые этапы: у нового события счёт с начала', async () => {
    const s = setup();
    const file = watched(dir().file('board.json'));
    const bookmark = new Bookmark({
      publisher: 'board',
      file,
      logger: s.app.logger,
      clock: s.app.clock,
      retryMs: 1,
    });
    const waiting = { stopped: new AbortController().signal, retry: false };
    await bookmark.open(waiting);
    await bookmark.marks('прерванное', waiting).start('base/first');

    // Прерванного в ленте больше нет: место ушло мимо него.
    await bookmark.shift({ seq: 2, eventId: 'чужое' }, waiting);
    await bookmark.marks('следующее', waiting).start('base/first');

    expect(await file.read()).toMatchObject({
      event: {
        eventId: 'следующее',
        stages: { 'base/first': { launches: 1 } },
      },
    });
  });

  test('catchUp дописывает сдвиг в конце', async () => {
    const s = setup();
    const board = s.member('board', s.feed);
    const reader = s.reader({ publishers: [board] });
    await reader.catchUp();
    for (const title of ['раз', 'два']) {
      await s.feed.append([{ envelope: added(title), to: { app: 'другие' } }]);
      await reader.catchUp();
    }

    expect(await board.progress.file.read()).toMatchObject({
      cursor: { seq: 2 },
    });
  });
});

describe('FeedReader: встроенный издатель', () => {
  test('база не читается — причина в логе, сосед идёт; починили — дошло', async () => {
    const s = setup();
    const own = new MemoryFeed({ clock: s.app.clock });
    let pending: EventEnvelope[] = [];
    let broken = false;
    const store: Outgoing = {
      modules: [BoardModuleDef],
      outgoing: {
        modules: [BoardModuleDef],
        routes: [
          route(CardEvents.added, 'all'),
          route(CardEvents.closed, 'all'),
        ],
      },
      pending: async () => {
        if (broken) throw new Error('database disk image is malformed');
        return pending;
      },
      mark: async (marks) => {
        const done = new Set(marks.map((mark) => mark.eventId));
        pending = pending.filter((e) => !done.has(e.eventId));
      },
      resend: async () => 0,
      state: async () => ({ new: pending.length, refused: 0 }),
    };
    const sender = new FeedSender({
      app: 'board',
      feed: own,
      stores: [store],
      api: { defs: [] },
      logger: new MemoryLogger(),
      clock: s.app.clock,
    });
    own.attach('board', sender);
    const reader = s.reader({
      feed: s.shared,
      publishers: [{ ...bare('board'), feed: own }, bare('people')],
    });
    await reader.catchUp();

    broken = true;
    pending = [added('раз')];
    await s.shared.put('people', joined('Ада'));
    await reader.catchUp();

    expect(s.calls).toEqual(['hello:Ада']);
    expect(s.ctx.logs.map((l) => l.message)).toEqual([
      'События издателя board не приходят: исходящие не отданы: database disk image is malformed',
    ]);

    broken = false;
    await reader.catchUp();

    expect(s.calls).toContain('wide:раз');
  });
});

test('логгер бросил — цикл идёт, событие доходит', async () => {
  const s = setup();
  const throwing = () => {
    throw new Error('лог закрыт');
  };
  const logger = {
    debug: throwing,
    info: throwing,
    warn: throwing,
    error: throwing,
  };
  const source = signed(s.feed);
  source.state.fails = 1;
  const board = s.member('board', source);
  const reader = new FeedReader({
    app: 'school',
    api: s.api,
    context: { ...s.app, logger },
    publishers: [board],
  });
  await board.progress.file.write({ cursor: null });
  await s.send({ ...added('не конверт'), eventId: '' }, added('раз'));

  await reader.catchUp();
  await reader.catchUp();

  expect(s.calls).toContain('wide:раз');
});

describe('FeedReader: уровень записи о пропаже', () => {
  test.each([
    ['setup', 'error'],
    ['tooLarge', 'error'],
    ['unavailable', 'warn'],
  ] as const)('FeedError(%s) — %s', async (kind, level) => {
    const s = setup();
    const board = s.member('board', {
      read: () => Promise.reject(new FeedError(kind, 'слова шины')),
    });

    await s.loop(board).drain(new AbortController().signal);

    expect(s.ctx.logs.map((l) => [l.level, l.message])).toEqual([
      [level, 'События издателя board не приходят: слова шины'],
    ]);
  });
});
