import { describe, expect, spyOn, test } from 'bun:test';
import * as v from 'valibot';
import { EventSubscriber } from '#core/app/events/event-subscriber';
import { ModuleDef } from '#core/domain/contracts/module-def';
import { EventDef } from '#core/domain/events/event-def';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { F } from '#core/kernel/fields/fields';
import { ok } from '#core/kernel/result/result';
import { MemoryBus } from '#core/testing/memory-bus';
import { useTempDir } from '#core/testing/temp-dir';
import { testEnvelope } from '#core/testing/test-envelope';
import { until } from '#core/testing/until';
import { InProcOutbox } from '../events/outbox';
import { SqliteStore } from '../sqlite/sqlite-store';
import { moduleOf } from '../sqlite/sqlite-store.test-kit';
import { JsonFile } from '../storage/json-file';
import type { FeedApi, Publisher } from './feed.types';
import { FeedReader } from './feed-reader';
import {
  added,
  BoardModuleDef,
  CardEvents,
  closed,
  contract,
  gate,
  PeopleModuleDef,
  PersonEvents,
  publisher,
  spied,
  watched,
  world,
} from './feed-reader.test-kit';
import { FeedSender, SENDER_TIMES } from './feed-sender';
import { FEED_DOWN_MS, FEED_POLL_MS } from './limits';
import { route } from './route';
import { StoredOutbox } from './stored-outbox';

const dir = useTempDir();

/** Читатель одного издателя поверх общего файла — «перезапуск» берёт новый. */
function setup(w = world()) {
  const path = dir().file('feed', 'board.json');
  const progress = watched(path);
  const source = spied(w.feed);
  const board = publisher(source, progress);
  const reader = (p: Publisher = board) =>
    new FeedReader({
      app: 'school',
      api: w.api,
      context: w.app,
      feed: w.feed.bus,
      publishers: [p],
    });
  const stored = () => new JsonFile(path).read();
  return { ...w, path, progress, source, board, reader, stored };
}

/** Издатель, чья сверка всегда оставляет запись с отказом. */
function failing(s: ReturnType<typeof setup>) {
  const state = { runs: 0 };
  const board = publisher(s.source, s.progress, {
    resync: async () => {
      state.runs += 1;
      return ok({ processed: 0, failed: 1 });
    },
  });
  return { state, board };
}

describe('FeedReader: от шины до реакций', () => {
  test('новостей нет — опрос через FEED_POLL_MS, а не пауза пропавшего', async () => {
    const s = setup();
    await s.progress.file.write({ cursor: null });
    using set = spyOn(globalThis, 'setTimeout');
    const asked = () => set.mock.calls.map(([, delay]) => delay);
    const reader = s.reader();

    reader.start();
    await until(() => asked().includes(FEED_POLL_MS));
    await reader.stop();

    expect(asked()).not.toContain(FEED_DOWN_MS);
    // Вместе с опросом отправителя — номинал меньше 5 с.
    expect(SENDER_TIMES.pollMs + FEED_POLL_MS).toBeLessThan(5000);
  });

  test('первое подключение: старое не доходит, место записано, сверка прошла', async () => {
    const s = setup();
    const old = added('старое');
    await s.send(old);

    await s.reader().catchUp();

    expect(s.calls).toEqual([]);
    expect(s.board.resyncs.count).toBe(1);
    expect(await s.stored()).toEqual({
      cursor: { seq: 1, eventId: old.eventId },
    });
  });

  test('реакции по порядку сборки, затем подписчик; закладка на событии', async () => {
    const s = setup();
    new EventSubscriber(s.app, 'screen').on(CardEvents.added, async (e) => {
      s.calls.push(`screen:${e.payload.title}`);
    });
    const reader = s.reader();
    await reader.catchUp();
    const one = added('раз');
    const two = added('два');
    await s.send(one, two);

    await reader.catchUp();

    expect(s.calls).toEqual(
      ['раз', 'два'].flatMap((t) =>
        ['first', 'second', 'wide', 'screen'].map((r) => `${r}:${t}`),
      ),
    );
    expect(await s.stored()).toEqual({
      cursor: { seq: 2, eventId: two.eventId },
    });
  });

  test('реакция на два события зовётся на каждое из них', async () => {
    const s = setup();
    const reader = s.reader();
    await reader.catchUp();
    await s.send(closed('всё'));

    await reader.catchUp();

    expect(s.calls).toEqual(['wide:всё']);
  });

  test('лишние поля конверта срезаны до реакции', async () => {
    const s = setup();
    const seen: unknown[] = [];
    s.behaviour.set('first', (e) => {
      seen.push(e.payload);
      return Promise.resolve();
    });
    const reader = s.reader();
    await reader.catchUp();
    await s.send({ ...added('раз'), payload: { title: 'раз', extra: 1 } });

    await reader.catchUp();

    expect(seen).toEqual([{ title: 'раз' }]);
  });
});

describe('FeedReader: отметки этапов', () => {
  test('отметка пишется после реакции, а не до; в файле — пройденные', async () => {
    const s = setup();
    const reader = s.reader();
    await reader.catchUp();
    const held = gate();
    s.behaviour.set('second', () => held.opened);
    const one = added('раз');
    await s.send(one);

    const run = reader.catchUp();
    while (!s.calls.includes('second:раз')) await Bun.sleep(1);
    expect(await s.stored()).toMatchObject({
      event: {
        eventId: one.eventId,
        stages: { 'base/first': { launches: 1, done: true } },
      },
    });
    expect(await s.stored()).toMatchObject({
      event: { stages: { 'base/second': { launches: 1, done: false } } },
    });
    held.open();
    await run;
  });

  test('после перезапуска отмеченная в файле реакция пропущена', async () => {
    const s = setup();
    await s.reader().catchUp();
    const one = added('раз');
    await s.send(one);
    await s.progress.file.write({
      cursor: null,
      event: {
        eventId: one.eventId,
        stages: { 'base/first': { launches: 1, done: true } },
      },
    });

    await s.reader().catchUp();

    expect(s.calls).toEqual(['second:раз', 'wide:раз']);
  });

  test('отметки чужого eventId не действуют на событие', async () => {
    const s = setup();
    await s.progress.file.write({
      cursor: null,
      event: {
        eventId: 'другое',
        stages: { 'base/first': { launches: 1, done: true } },
      },
    });
    await s.send(added('раз'));

    await s.reader().catchUp();

    expect(s.calls).toEqual(['first:раз', 'second:раз', 'wide:раз']);
  });
});

describe('FeedReader: место', () => {
  test('lost — конец журнала, записанный до сверки', async () => {
    const s = setup();
    await s.progress.file.write({ cursor: { seq: 7, eventId: 'нет такого' } });
    const last = added('старое');
    await s.send(last);
    const atResync: unknown[] = [];

    await s
      .reader(
        publisher(s.source, s.progress, {
          resync: async () => {
            atResync.push(await s.stored());
            return { ok: true, value: undefined };
          },
        }),
      )
      .catchUp();

    expect(s.calls).toEqual([]);
    const head = { cursor: { seq: 1, eventId: last.eventId } };
    expect(await s.stored()).toEqual(head);
    // `start` — до ответа издателя, `lost` — прогон после записи места.
    expect(atResync).toHaveLength(2);
    expect(atResync[1]).toEqual(head);
    expect(s.logged().map(([level]) => level)).toEqual(['warn']);
    expect(s.ctx.logs.map((l) => l.message)).toEqual([
      'Место издателя board в журнале шины не нашлось: встаём на конец',
    ]);
  });

  test('первое подключение: место записано до начала сверки', async () => {
    const s = setup();
    const written: number[] = [];

    await s
      .reader(
        publisher(s.source, s.progress, {
          resync: async () => {
            written.push(s.progress.writes.length);
            return { ok: true, value: undefined };
          },
        }),
      )
      .catchUp();

    expect(written).toEqual([1]);
  });

  test.each([
    ['другой eventId', { seq: 1, eventId: 'чужой' }],
    ['другой номер', { seq: 9, eventId: '' }],
  ])('lost переписывает закладку: %s', async (_case, stale) => {
    const s = setup();
    const last = added('старое');
    await s.send(last);
    await s.progress.file.write({
      cursor: { ...stale, eventId: stale.eventId || last.eventId },
    });

    await s.reader().catchUp();

    expect(await s.stored()).toEqual({
      cursor: { seq: 1, eventId: last.eventId },
    });
  });

  test.each([
    ['не JSON', '{'],
    ['не по схеме', '{"cursor": 5}'],
  ])(
    'негодный файл (%s) — error и конец журнала, как нет файла',
    async (_c, text) => {
      const s = setup();
      await s.send(added('старое'));
      await Bun.write(s.path, text);

      await s.reader().catchUp();

      expect(s.calls).toEqual([]);
      expect(await s.stored()).toMatchObject({ cursor: { seq: 1 } });
      expect(s.logged().map(([level]) => level)).toEqual(['error']);
      expect(s.ctx.logs.map((l) => l.message)).toEqual([
        'Файл закладки издателя board не разбирается: начинаем с конца журнала',
      ]);
    },
  );

  test('чужие события позади двигают закладку', async () => {
    const s = setup();
    const reader = s.reader();
    await reader.catchUp();
    const envelope = added('не нам');
    await s.feed.append([{ envelope, to: { app: 'другие' } }]);

    await reader.catchUp();

    expect(await s.stored()).toEqual({
      cursor: { seq: 1, eventId: envelope.eventId },
    });
  });

  test('пустые опросы файла не касаются и в журнал не пишут', async () => {
    const s = setup();
    const reader = s.reader();
    await s.send(added('старое'));
    await reader.catchUp();
    const written = s.progress.writes.length;

    for (let i = 0; i < 100; i++) await reader.catchUp();

    expect(s.progress.writes.length).toBe(written);
    expect(s.source.asked.length).toBeGreaterThan(100);
    expect(s.ctx.logs).toEqual([]);
    expect(s.ctx.oplog.records).toEqual([]);
  });
});

/** Значения полей — только у событий и записей реакции, не у читателя. */
const SECRET = 'слова человека';

describe('FeedReader: разбор и отказы этапов', () => {
  async function connected(w = world()) {
    const s = setup(w);
    const reader = s.reader();
    await reader.catchUp();
    return { ...s, catchUp: () => reader.catchUp() };
  }

  test.each([
    [
      'Err',
      () => Promise.resolve(CoreErrors.SERVER_INTERNAL.err()),
      'SERVER_INTERNAL',
    ],
    [
      'бросок react',
      () => Promise.reject(new TypeError(SECRET)),
      'SERVER_INTERNAL',
    ],
  ])(
    'реакция: %s — error, следующие этапы и событие идут',
    async (_c, fail, code) => {
      const s = await connected();
      s.behaviour.set('first', (e) =>
        (e.payload as { title: string }).title === SECRET
          ? fail()
          : Promise.resolve(),
      );
      const bad = added(SECRET);
      await s.send(bad, added('два'));

      await s.catchUp();

      // `SERVER_INTERNAL` временный: три вызова без пауз (`catchUp`).
      expect(s.calls.slice(5)).toEqual(['first:два', 'second:два', 'wide:два']);
      expect(s.calls.slice(0, 5)).toEqual(
        ['first', 'first', 'first', 'second', 'wide'].map(
          (r) => `${r}:${SECRET}`,
        ),
      );
      expect(s.logged()).toEqual([
        [
          'error',
          {
            publisher: 'board',
            reaction: 'base/first',
            event: 'board.card.added',
            eventId: bad.eventId,
            error: code,
          },
        ],
      ]);
    },
  );

  test('react приложения бросил сам — тоже error и дальше', async () => {
    const w = world();
    const react = w.api.react.bind(w.api);
    w.api.react = (reaction, envelope) =>
      reaction.name === 'first'
        ? Promise.reject(new RangeError(SECRET))
        : react(reaction, envelope);
    const s = await connected(w);
    await s.send(added('раз'));

    await s.catchUp();

    expect(s.calls).toEqual(['second:раз', 'wide:раз']);
    expect(s.logged()).toMatchObject([['error', { error: 'RangeError' }]]);
    expect(JSON.stringify(s.logged())).not.toContain(SECRET);
  });

  test('deliver бросил — error, следующее событие прошло', async () => {
    const bus = new MemoryBus();
    const s = await connected(world({ bus }));
    bus.subscribe(CardEvents.added, async () => {
      throw new Error(SECRET);
    });
    const one = added('раз');
    await s.send(one, added('два'));

    await s.catchUp();

    expect(s.calls).toContain('wide:два');
    expect(s.logged()[0]).toEqual([
      'error',
      {
        publisher: 'board',
        event: 'board.card.added',
        eventId: one.eventId,
        error: 'Error',
      },
    ]);
    expect(JSON.stringify(s.logged())).not.toContain(SECRET);
  });

  test('незнакомое имя — warn раз за запуск, закладка идёт дальше', async () => {
    const s = await connected();
    const unknown = () => ({ ...added('раз'), name: 'board.card.new' });
    const last = unknown();
    await s.send(unknown(), last);

    await s.catchUp();

    expect(s.logged()).toMatchObject([['warn', { event: 'board.card.new' }]]);
    expect(await s.stored()).toEqual({
      cursor: { seq: 2, eventId: last.eventId },
    });
  });

  test('поля не по схеме — error с путями без значений, событие пропущено', async () => {
    const s = await connected();
    const bad = { ...added('раз'), payload: { title: 5, text: SECRET } };
    await s.send(bad, added('два'));

    await s.catchUp();

    expect(s.calls).toEqual(['first:два', 'second:два', 'wide:два']);
    expect(s.logged()).toEqual([
      [
        'error',
        {
          publisher: 'board',
          event: 'board.card.added',
          eventId: bad.eventId,
          paths: ['title'],
        },
      ],
    ]);
    expect(JSON.stringify(s.ctx.logs)).not.toContain(SECRET);
  });

  test('не конверт — error, следующее событие прошло', async () => {
    const s = await connected();
    await s.send({ ...added('раз'), correlationId: 5 } as never, added('два'));

    await s.catchUp();

    expect(s.calls).toEqual(['first:два', 'second:два', 'wide:два']);
    expect(s.logged()).toEqual([['error', { publisher: 'board', seq: 1 }]]);
  });
});

describe('FeedReader: сверка', () => {
  test.each([
    ['failed', () => Promise.resolve(ok({ processed: 0, failed: 1 }))],
    ['Err', () => Promise.resolve(CoreErrors.SERVER_INTERNAL.err())],
    ['бросок', () => Promise.reject(new Error(SECRET))],
  ])(
    'нечистая (%s) — прогон на вызов, warn один, события идут',
    async (_c, resync) => {
      const s = setup();
      let runs = 0;
      const reader = s.reader(
        publisher(s.source, s.progress, {
          resync: () => {
            runs += 1;
            return resync();
          },
        }),
      );
      await reader.catchUp();
      await s.send(added('раз'));

      await reader.catchUp();

      expect(runs).toBe(2);
      expect(s.calls).toEqual(['first:раз', 'second:раз', 'wide:раз']);
      expect(s.logged().map(([level]) => level)).toEqual(['warn']);
      expect(JSON.stringify(s.logged())).not.toContain(SECRET);
    },
  );

  test('постоянно failed: 1 — один прогон на вызов, с пропущенным событием два', async () => {
    const s = setup();
    const { state, board } = failing(s);
    const reader = s.reader(board);
    await reader.catchUp();
    await reader.catchUp();
    expect(state.runs).toBe(2);
    await s.send({ ...added('раз'), payload: {} });

    await reader.catchUp();

    expect(state.runs).toBe(4);
  });

  test('start() после нечистого catchUp сверяет сразу', async () => {
    const s = setup();
    const { state, board } = failing(s);
    const reader = s.reader(board);
    await reader.catchUp();

    reader.start();
    await until(() => state.runs === 2);
    await reader.stop();
  });

  test('издатель новее читателя: незнакомое прошло мимо, после обновления — дошло', async () => {
    const s = setup();
    const older = publisher(s.source, s.progress, {
      modules: [contract('board', 'card', { added: CardEvents.added })],
    });
    const before = s.reader(older);
    await before.catchUp();
    await s.send(closed('раз'));
    s.ctx.logs.length = 0;
    await before.catchUp();

    expect(s.calls).toEqual([]);
    expect(s.logged()).toMatchObject([
      ['warn', { event: CardEvents.closed.name }],
    ]);
    expect(older.resyncs.count).toBe(1);

    const after = s.reader();
    await after.catchUp();
    expect(s.board.resyncs.count).toBe(1);
    await s.send(closed('два'));
    await after.catchUp();

    expect(s.calls).toEqual(['wide:два']);
  });

  test('события и catchUp ждут конца идущей сверки', async () => {
    const s = setup();
    await s.progress.file.write({ cursor: null });
    await s.send(added('раз'));
    const held = gate();
    let finished = false;
    const run = s
      .reader(
        publisher(s.source, s.progress, {
          resync: async () => {
            await held.opened;
            return ok();
          },
        }),
      )
      .catchUp()
      .then(() => {
        finished = true;
      });
    await Bun.sleep(20);

    expect(s.calls).toEqual([]);
    expect(finished).toBe(false);
    held.open();
    await run;
    expect(s.calls).toHaveLength(3);
  });

  test('catchUp ждёт сверку и без событий', async () => {
    const s = setup();
    const held = gate();
    let finished = false;
    const run = s
      .reader(
        publisher(s.source, s.progress, {
          resync: async () => {
            await held.opened;
            return ok();
          },
        }),
      )
      .catchUp()
      .then(() => {
        finished = true;
      });
    await Bun.sleep(20);

    expect(finished).toBe(false);
    held.open();
    await run;
  });
});

describe('FeedReader: несколько издателей и вызовов', () => {
  test('сверка одного издателя зависла — события второго идут', async () => {
    const s = setup();
    await s.progress.file.write({ cursor: null });
    await s.send(added('раз'));
    let hanging = false;
    const people = publisher(
      spied(s.feed),
      watched(dir().file('people.json')),
      {
        name: 'people',
        modules: [PeopleModuleDef],
        resync: () => {
          hanging = true;
          return new Promise(() => {});
        },
      },
    );
    const reader = new FeedReader({
      app: 'school',
      api: s.api,
      context: s.app,
      feed: s.feed.bus,
      publishers: [people, s.board],
    });

    reader.start();
    await until(() => hanging && s.calls.length === 3);

    await reader.stop();
  });

  test('сверка повторяется через минуту, дальше вдвое реже, до часа', async () => {
    const s = setup();
    const { state, board } = failing(s);
    const real = globalThis.setTimeout;
    const asked: number[] = [];
    // Паузы повтора — сразу; срок ожидания (60 с) снимает конец прогона.
    using _timers = spyOn(globalThis, 'setTimeout').mockImplementation(((
      run: (...args: unknown[]) => void,
      ms = 0,
      ...args: unknown[]
    ) => {
      if (ms >= 60_000) asked.push(ms);
      return real(run, ms >= 60_000 ? 1 : ms, ...args);
    }) as typeof setTimeout);
    const reader = s.reader(board);

    reader.start();
    await until(() => state.runs >= 10);
    await reader.stop();

    const seconds = asked.map((ms) => ms / 1000);
    expect([...new Set(seconds)]).toEqual([60, 120, 240, 480, 960, 1920, 3600]);
    expect(seconds.filter((t) => t === 3600).length).toBeGreaterThan(1);
  });

  test('один издатель висит — второй идёт', async () => {
    const w = world();
    const s = setup(w);
    const stuck = spied(w.feed);
    stuck.control.answer = () => new Promise(() => {});
    const people = publisher(stuck, watched(dir().file('people.json')), {
      name: 'people',
      modules: [PeopleModuleDef],
    });
    const reader = new FeedReader({
      app: 'school',
      api: w.api,
      context: w.app,
      feed: w.feed.bus,
      publishers: [people, s.board],
    });
    reader.start();

    while (s.progress.writes.length === 0) await Bun.sleep(1);

    expect(stuck.asked).toEqual([undefined]);
    await reader.stop();
  });

  test('читает двух издателей и само издаёт: в шине от него — только своё', async () => {
    const NoteEvents = EventDef.define('desk.note', {
      made: {
        label: 'Записано',
        description: 'Своё событие приложения.',
        exposed: true,
        payload: v.object({ title: F.string('текст') }),
      },
    });
    const w = world();
    const s = setup(w);
    const store = new SqliteStore({
      path: ':memory:',
      modules: [moduleOf(NoteEvents).module],
      clock: w.app.clock,
      outgoing: {
        modules: [moduleOf(NoteEvents, true).module],
        routes: [route(NoteEvents.made, 'all')],
      },
    });
    const outbox = new StoredOutbox({
      store,
      logger: w.app.logger,
      next: new InProcOutbox(w.bus),
    });
    const sender = new FeedSender({
      app: 'school',
      feed: w.feed.bus,
      stores: [store],
      api: { defs: [] },
      logger: w.app.logger,
      clock: w.app.clock,
    });
    w.behaviour.set('first', () =>
      outbox.put([testEnvelope(NoteEvents.made, { title: 'по карточке' })]),
    );
    const down = spied(w.feed);
    down.control.answer = () => Promise.reject(new Error('издатель лежит'));
    const people = publisher(down, watched(dir().file('people.json')), {
      name: 'people',
      modules: [PeopleModuleDef],
    });
    const reader = new FeedReader({
      app: 'school',
      api: w.api,
      context: w.app,
      feed: w.feed.bus,
      publishers: [people, s.board],
    });
    await s.progress.file.write({ cursor: null });
    await s.send(added('раз'));

    reader.start();
    await until(() => w.calls.includes('wide:раз'));
    await reader.stop();
    await sender.flush();

    expect(down.asked).toHaveLength(1);
    const own = await w.feed.bus.from('school').read('кто угодно', null);
    expect(own).toMatchObject({
      events: [{ envelope: { name: 'desk.note.made' } }],
    });
    expect(own.kind === 'page' && own.events).toHaveLength(1);
  });

  test.each(['start', 'catchUp'] as const)(
    'stop во время %s ждёт идущий этап',
    async (way) => {
      const s = setup();
      await s.progress.file.write({ cursor: null });
      await s.send(added('раз'));
      const held = gate();
      s.behaviour.set('first', () => held.opened);
      const reader = s.reader();
      const caught = way === 'catchUp' ? reader.catchUp() : reader.start();
      while (s.calls.length < 1) await Bun.sleep(1);

      let stopped = false;
      const stop = reader.stop().then(() => {
        stopped = true;
      });
      await Bun.sleep(10);
      expect(stopped).toBe(false);
      held.open();
      await stop;
      await caught;

      expect(s.calls).toEqual(['first:раз']);
    },
  );

  test('catchUp: издатель с висящим запросом не держит второго', async () => {
    const s = setup();
    await s.progress.file.write({ cursor: null });
    await s.send(added('раз'));
    const stuck = spied(s.feed);
    stuck.control.answer = () => new Promise(() => {});
    const people = publisher(stuck, watched(dir().file('people.json')), {
      name: 'people',
      modules: [PeopleModuleDef],
    });
    const reader = new FeedReader({
      app: 'school',
      api: s.api,
      context: s.app,
      feed: s.feed.bus,
      publishers: [people, s.board],
    });

    const caught = reader.catchUp();
    await until(() => s.calls.length === 3);

    await reader.stop();
    await caught;
  });

  /** Два издателя на одной шине: у каждого своё имя, договор и файл. */
  async function pair() {
    const s = setup();
    const source = spied(s.feed);
    const progress = watched(dir().file('people.json'));
    const people = publisher(source, progress, {
      name: 'people',
      modules: [PeopleModuleDef],
    });
    const reader = new FeedReader({
      app: 'school',
      api: s.api,
      context: s.app,
      feed: s.feed.bus,
      publishers: [s.board, people],
    });
    return { ...s, people: { source, progress }, reader };
  }

  test('этап после недошедшего запуска держит и другого издателя', async () => {
    const s = await pair();
    const one = added('раз');
    await s.send(one);
    await s.progress.file.write({
      cursor: null,
      event: {
        eventId: one.eventId,
        stages: { 'base/first': { launches: 1, done: false } },
      },
    });
    await s.people.progress.file.write({ cursor: null });
    const joined = { ...added('два'), name: PersonEvents.joined.name };
    s.people.source.control.answer = async (after) => {
      // Сосед получает событие, когда этап уже идёт в одиночку.
      await until(() => s.calls.length >= 1);
      const next = { seq: 1, eventId: joined.eventId };
      const events = after ? [] : [{ seq: 1, envelope: joined }];
      return { kind: 'page', events, next };
    };
    const held = gate();
    s.behaviour.set('first', () => held.opened);
    let delivered = 0;
    s.bus.subscribe(PersonEvents.joined, async () => {
      delivered += 1;
    });

    const caught = s.reader.catchUp();
    await until(() => s.people.source.asked.length === 1);
    await Bun.sleep(30);

    expect(delivered).toBe(0);
    held.open();
    await caught;
    expect(delivered).toBe(1);
  });

  test('catchUp упал у одного — следующий вызов ждёт второго', async () => {
    const s = await pair();
    await s.progress.file.write({ cursor: null });
    await s.send(added('раз'));
    s.api.reactionsTo = () => {
      throw new TypeError('сбой');
    };
    const held = gate();
    s.people.source.control.answer = async () => {
      await held.opened;
      return { kind: 'page', events: [], next: null };
    };

    let failed = false;
    const caught = s.reader.catchUp().catch(() => {
      failed = true;
    });
    await Bun.sleep(30);

    expect(failed).toBe(false);
    held.open();
    await caught;
    expect(failed).toBe(true);
  });

  test('сроки по умолчанию: опрос 2 с, пропажа 10 с, этап 60 с, повторы 1 и 5 с', async () => {
    const s = await pair();
    await s.progress.file.write({ cursor: null });
    await s.send(added('раз'));
    s.people.source.control.answer = () => Promise.reject(new Error('нет'));
    s.behaviour.set('first', () =>
      Promise.resolve(CoreErrors.SERVER_INTERNAL.err()),
    );
    const real = globalThis.setTimeout;
    const asked = new Set<number>();
    // Большие паузы — сразу, но не срок: этап отвечает раньше него.
    using _timers = spyOn(globalThis, 'setTimeout').mockImplementation(((
      run: (...args: unknown[]) => void,
      ms = 0,
      ...args: unknown[]
    ) => {
      if (ms >= 1000) asked.add(ms);
      return real(run, ms >= 1000 && ms < 60_000 ? 1 : ms, ...args);
    }) as typeof setTimeout);

    s.reader.start();
    await until(() => asked.size === 5);
    await s.reader.stop();

    expect([...asked].sort((a, b) => a - b)).toEqual([
      1000, 2000, 5000, 10_000, 60_000,
    ]);
  });

  test('publishers пуст — законно', async () => {
    const w = world();
    const reader = new FeedReader({
      app: 'school',
      api: w.api,
      context: w.app,
      feed: w.feed.bus,
      publishers: [],
    });

    await reader.catchUp();
    await reader.stop();
  });

  test('два catchUp сразу — реакция один раз', async () => {
    const s = setup();
    const reader = s.reader();
    await reader.catchUp();
    await s.send(added('раз'));

    await Promise.all([reader.catchUp(), reader.catchUp()]);

    expect(s.calls).toEqual(['first:раз', 'second:раз', 'wide:раз']);
  });

  test('start читает, stop кончает; catchUp после start, второй start и start после stop — исключения', async () => {
    const s = setup();
    await s.progress.file.write({ cursor: null });
    await s.send(added('раз'));
    const reader = s.reader();

    reader.start();
    while (s.calls.length < 3) await Bun.sleep(1);

    expect(() => reader.start()).toThrow('FeedReader');
    await expect(reader.catchUp()).rejects.toThrow('FeedReader');
    await reader.stop();
    await reader.stop();
    expect(() => reader.start()).toThrow('FeedReader');
    await expect(reader.catchUp()).rejects.toThrow('FeedReader');
  });

  test('start после stop без запуска — исключение', async () => {
    const reader = setup().reader();
    await reader.stop();

    expect(() => reader.start()).toThrow('FeedReader');
    await expect(reader.catchUp()).rejects.toThrow('FeedReader');
  });

  test('start во время catchUp — цикл ждёт его конца', async () => {
    const s = setup();
    await s.progress.file.write({ cursor: null });
    await s.send(added('раз'));
    const reader = s.reader();

    const caught = reader.catchUp();
    reader.start();
    await caught;
    await Bun.sleep(10);
    await reader.stop();

    expect(s.calls).toEqual(['first:раз', 'second:раз', 'wide:раз']);
  });
});

describe('FeedReader: сборка', () => {
  const w = world();
  const base = publisher(w.feed, watched('/нет/board.json'));
  const other = publisher(w.feed, watched('/нет/people.json'), {
    name: 'people',
    modules: [PeopleModuleDef],
  });
  const build =
    (publishers: readonly Publisher[], app = 'school') =>
    () =>
      new FeedReader({
        app,
        api: w.api,
        context: w.app,
        feed: w.feed.bus,
        publishers,
      });
  const jsonAt = (path: string, p: Publisher): Publisher => ({
    ...p,
    progress: new JsonFile(path),
  });
  const Internal = ModuleDef.define({
    name: 'inner',
    label: 'inner',
    description: 'Не договор.',
    dependsOn: [],
    aggregates: [],
    useCases: [],
    reactions: [],
    jobs: [],
  });

  test.each([
    ['пустое имя приложения', build([base], '')],
    ['пустое имя издателя', build([{ ...base, name: '' }])],
    ['одно имя', build([base, { ...other, name: 'board' }])],
    ['один модуль', build([base, { ...other, modules: [BoardModuleDef] }])],
    [
      'одна закладка по ссылке',
      build([base, { ...other, progress: base.progress }]),
    ],
    [
      'один путь у двух JsonFile',
      build([jsonAt('/нет/a.json', base), jsonAt('/нет/./a.json', other)]),
    ],
    [
      'внутренний Def вместо договора',
      build([{ ...base, modules: [Internal] }]),
    ],
  ])('%s — исключение', (_case, make) => {
    expect(make).toThrow('FeedReader: ');
  });

  test('реакция на событие без издателя — warn на каждую пару', () => {
    const own = world();
    new FeedReader({
      app: 'school',
      api: own.api,
      context: own.app,
      feed: own.feed.bus,
      publishers: [other],
    });

    expect(own.logged()).toEqual(
      [
        ['base/first', 'board.card.added'],
        ['base/second', 'board.card.added'],
        ['top/wide', 'board.card.added'],
        ['top/wide', 'board.card.closed'],
      ].map(([reaction, event]) => ['warn', { reaction, event }]),
    );
  });

  test('издатели на месте — ни записи', () => {
    const own = world();
    new FeedReader({
      app: 'school',
      api: own.api,
      context: own.app,
      feed: own.feed.bus,
      publishers: [base, other],
    });

    expect(own.ctx.logs).toEqual([]);
  });

  test('один модуль дважды у одного издателя — законно', () => {
    expect(
      build([{ ...base, modules: [BoardModuleDef, BoardModuleDef] }]),
    ).not.toThrow();
  });

  /** Для `warn` читателю нужны только `defs`. */
  const only = (defs: FeedApi['defs']): FeedApi => ({
    defs,
    reactionsTo: () => [],
    react: async () => ok(),
  });

  test('реакция на событие своего модуля — без warn', () => {
    const own = world();
    // Тот же агрегат с событиями, но модуль свой, а не договор.
    const Own = ModuleDef.define({
      name: 'board',
      label: 'board',
      description: 'Свой модуль.',
      dependsOn: [],
      aggregates: BoardModuleDef.aggregates,
      useCases: [],
      reactions: own.api.defs.flatMap((m) => m.reactions),
      jobs: [],
    });
    new FeedReader({
      app: 'school',
      api: only([Own]),
      context: own.app,
      feed: own.feed.bus,
      publishers: [],
    });

    expect(own.ctx.logs).toEqual([]);
  });

  test('реакция на событие внешнего модуля приложения без издателя — warn', () => {
    const own = world();
    new FeedReader({
      app: 'school',
      api: only([BoardModuleDef, ...own.api.defs]),
      context: own.app,
      feed: own.feed.bus,
      publishers: [],
    });

    expect(own.logged()).toHaveLength(4);
  });

  test('типы: без resync, progress, feed читателя и с лишним ключом не собирается', () => {
    const { resync, progress, ...rest } = base;
    const wrong = () => {
      // @ts-expect-error нет resync
      const a: Publisher = { ...rest, progress };
      // @ts-expect-error нет progress
      const b: Publisher = { ...rest, resync };
      // @ts-expect-error лишний ключ
      const c: Publisher = { ...rest, progress, resync, extra: 1 };
      // @ts-expect-error своей шины у издателя нет
      const d: Publisher = { ...rest, progress, resync, source: base.feed };
      const e = new FeedReader(
        // @ts-expect-error читатель без шины
        { app: 'school', api: w.api, context: w.app, publishers: [] },
      );
      return [a, b, c, d, e, PersonEvents];
    };
    expect(wrong).toBeFunction();
  });
});
