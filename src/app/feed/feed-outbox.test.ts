import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { AggregateDef } from '#core/domain/aggregate/aggregate-def';
import { ModuleDef } from '#core/domain/contracts/module-def';
import { EventDef } from '#core/domain/events/event-def';
import { ErrorDef } from '#core/kernel/errors/error-def';
import { BaseEntityFields, F } from '#core/kernel/fields/fields';
import { RecordingBus } from '#core/testing/memory-bus';
import { MemoryLogger } from '#core/testing/memory-logger';
import { testUuid } from '#core/testing/test-uuid';
import type { EventEnvelope } from '../events/event-envelope';
import type { EventFeed, FeedEntry, FeedPage } from './feed.types';
import { FeedOutbox } from './feed-outbox';
import { FEED_EVENT_BYTES } from './limits';
import { MemoryEventFeed } from './memory-event-feed';
import { route } from './route';

const event = <P extends v.GenericSchema>(payload: P, exposed = true) => ({
  label: 'Событие',
  description: 'Событие доски.',
  exposed,
  payload,
});

const CardEvents = EventDef.define('board.card', {
  added: event(v.object({ owner: F.string('чей'), title: F.string('текст') })),
  closed: event(v.object({ title: F.string('текст') })),
  touched: event(v.object({}), false),
});

const cardModule = (
  events: Record<string, EventDef>,
  external = true,
  name = 'board',
) =>
  ModuleDef.define({
    name,
    label: 'Доска',
    description: 'Договор доски.',
    external,
    dependsOn: [],
    aggregates: [
      AggregateDef.define({
        name: 'card',
        label: 'Карточка',
        description: 'Карточка доски.',
        state: v.object({ ...BaseEntityFields }),
        events,
        errors: ErrorDef.define('CARD', {}),
      }),
    ],
    useCases: [],
    reactions: [],
    jobs: [],
  });

const BoardModuleDef = cardModule(CardEvents);

const envelope = (
  n: number,
  name: string,
  payload: object = {},
): EventEnvelope =>
  ({
    name,
    payload,
    eventId: testUuid(n),
    occurredAt: 0,
    aggregateId: testUuid(1),
    cause: { kind: 'request', requestId: `r-${n}` },
    correlationId: `c-${n}`,
  }) as EventEnvelope;

const added = (n: number, owner: string, title = 'задача'): EventEnvelope =>
  envelope(n, CardEvents.added.name, { owner, title });
const closed = (n: number): EventEnvelope =>
  envelope(n, CardEvents.closed.name, { title: 'готово' });
const touched = (n: number): EventEnvelope =>
  envelope(n, CardEvents.touched.name);

const ROUTES = [
  route(CardEvents.added, ({ payload }) =>
    payload.owner === 'никому' ? null : { app: payload.owner },
  ),
  route(CardEvents.closed, 'all'),
];

function setup(
  routes = ROUTES,
  append?: (entries: readonly FeedEntry[]) => Promise<void>,
) {
  const logger = new MemoryLogger();
  const published: EventEnvelope[] = [];
  const memory = new MemoryEventFeed(() => 0);
  const batches: (readonly FeedEntry[])[] = [];
  const feed: EventFeed = {
    read: (app, after) => memory.read(app, after),
    append: async (entries) => {
      batches.push(entries);
      await (append ? append(entries) : memory.append(entries));
    },
  };
  const outbox = new FeedOutbox({
    bus: new RecordingBus(published),
    feed,
    logger,
    modules: [BoardModuleDef],
    routes,
  });
  const errors = () => logger.records.filter((r) => r.level === 'error');
  return { outbox, logger, errors, published, batches, feed };
}

const idsFor = async (feed: EventFeed, app: string): Promise<string[]> => {
  const page: FeedPage = await feed.read(app, null);
  return page.kind === 'page'
    ? page.events.map((e) => (e.envelope as EventEnvelope).eventId)
    : [];
};

describe('FeedOutbox — партия', () => {
  test('названное — в ленту с адресатом, вся партия — в шину по порядку', async () => {
    const { outbox, feed, published, batches, logger } = setup();
    const batch = [added(10, 'школа'), touched(11), closed(12)];
    await outbox.put(batch);
    expect(published).toEqual(batch);
    expect(batches).toHaveLength(1);
    expect(await idsFor(feed, 'школа')).toEqual([testUuid(10), testUuid(12)]);
    expect(await idsFor(feed, 'бот')).toEqual([testUuid(12)]);
    expect(logger.records).toEqual([]);
  });

  test('лента записана до шины', async () => {
    const seen: number[] = [];
    const published: EventEnvelope[] = [];
    const outbox = new FeedOutbox({
      bus: new RecordingBus(published),
      feed: {
        read: async () => ({ kind: 'page', events: [], next: null }),
        append: async () => {
          await Bun.sleep(1);
          seen.push(published.length);
        },
      },
      logger: new MemoryLogger(),
      modules: [BoardModuleDef],
      routes: ROUTES,
    });
    await outbox.put([closed(10)]);
    expect(seen).toEqual([0]);
    expect(published).toHaveLength(1);
  });

  test('партия без маршрута не обгоняет в шине прежнюю, пока лента занята', async () => {
    const gate = Promise.withResolvers<void>();
    const { outbox, published } = setup(ROUTES, () => gate.promise);
    const first = outbox.put([added(2, 'школа')]);
    const second = outbox.put([touched(3)]);
    await Bun.sleep(0);
    expect(published).toEqual([]);
    gate.resolve();
    await Promise.all([first, second]);
    expect(published.map((e) => e.name)).toEqual([
      CardEvents.added.name,
      CardEvents.touched.name,
    ]);
  });

  test('партии уходят в ленту сразу, не дожидаясь прежней', async () => {
    const gate = Promise.withResolvers<void>();
    const { outbox, batches } = setup(ROUTES, () => gate.promise);
    const puts = [outbox.put([closed(2)]), outbox.put([closed(3)])];
    await Bun.sleep(0);
    expect(batches).toHaveLength(2);
    gate.resolve();
    await Promise.all(puts);
  });

  test('`to` вернул null — записи нет и лога нет; пустой партии в ленту нет', async () => {
    const { outbox, batches, published, logger } = setup();
    await outbox.put([added(10, 'никому'), touched(11)]);
    expect(batches).toEqual([]);
    expect(published).toHaveLength(2);
    expect(logger.records).toEqual([]);
  });

  test.each([
    [
      'бросил',
      () => {
        throw new TypeError('Иванова Мария');
      },
    ],
    ['вернул undefined', () => undefined as never],
    ['вернул пустое имя', () => ({ app: '' })],
  ])(
    '`to` %s — выпадает одно событие, `error` без значений',
    async (how, to) => {
      const { outbox, feed, published, errors } = setup([
        route(CardEvents.added, to),
        route(CardEvents.closed, 'all'),
      ]);
      const batch = [added(10, 'школа', 'Иванова Мария'), closed(11)];
      await outbox.put(batch);
      expect(published).toEqual(batch);
      expect(await idsFor(feed, 'школа')).toEqual([testUuid(11)]);
      expect(errors()).toHaveLength(1);
      expect(errors()[0]?.meta).toMatchObject({
        event: CardEvents.added.name,
        eventId: testUuid(10),
      });
      const reason =
        how === 'бросил'
          ? 'маршрут бросил TypeError'
          : 'маршрут не назвал адресата';
      expect(errors()[0]?.message).toContain(`не в ленте: ${reason}`);
      expect(JSON.stringify(errors())).not.toContain('Иванова');
    },
  );

  test('событие больше предела не идёт в ленту; ровно предел — идёт', async () => {
    const { outbox, feed, published, errors } = setup();
    const sized = (n: number, bytes: number) => {
      const bare = added(n, 'школа', '');
      const pad = bytes - Buffer.byteLength(JSON.stringify(bare));
      return added(n, 'школа', 'x'.repeat(pad));
    };
    const batch = [
      sized(10, FEED_EVENT_BYTES + 1),
      sized(11, FEED_EVENT_BYTES),
      closed(12),
    ];
    await outbox.put(batch);
    expect(published).toEqual(batch);
    expect(await idsFor(feed, 'школа')).toEqual([testUuid(11), testUuid(12)]);
    expect(errors()).toHaveLength(1);
    expect(errors()[0]?.meta).toMatchObject({ eventId: testUuid(10) });
    expect(errors()[0]?.message).toContain(`больше ${FEED_EVENT_BYTES} байт`);
    expect(JSON.stringify(errors())).not.toContain('xxxx');
  });

  test('конверт не сериализуется — `error` называет это, а не маршрут', async () => {
    const { outbox, feed, published, errors } = setup();
    const broken = envelope(10, CardEvents.added.name, {
      owner: 'школа',
      size: 1n,
    });
    const batch = [broken, closed(11)];
    await outbox.put(batch);
    expect(published).toEqual(batch);
    expect(await idsFor(feed, 'школа')).toEqual([testUuid(11)]);
    expect(errors().map((e) => e.message)).toEqual([
      `Событие ${CardEvents.added.name} не в ленте: конверт не сериализуется (TypeError)`,
    ]);
    expect(errors()[0]?.meta).toMatchObject({ eventId: testUuid(10) });
  });

  test('лента бросила — партия принята, шина получила, одна `error`', async () => {
    const { outbox, published, errors } = setup(ROUTES, async () => {
      throw new Error('database is locked');
    });
    const batch = [added(10, 'школа', 'Иванова Мария'), closed(11)];
    await outbox.put(batch);
    expect(published).toEqual(batch);
    expect(errors()).toHaveLength(1);
    expect(errors()[0]?.meta).toMatchObject({
      eventIds: [testUuid(10), testUuid(11)],
      error: 'database is locked',
    });
    expect(JSON.stringify(errors())).not.toContain('Иванова');
  });
});

describe('FeedOutbox — отказы сборки', () => {
  const build = (
    modules: ReturnType<typeof cardModule>[],
    routes: ReturnType<typeof route>[],
  ) =>
    new FeedOutbox({
      bus: new RecordingBus(),
      feed: new MemoryEventFeed(() => 0),
      logger: new MemoryLogger(),
      modules,
      routes,
    });
  const withPayload = (payload: v.GenericSchema) => {
    const events = EventDef.define('board.card', { keyed: event(payload) });
    return () => build([cardModule(events)], [route(events.keyed, 'all')]);
  };
  const password = () => F.secret(F.string('пароль'));

  test.each([
    [
      'внутренний Def вместо договора',
      () => build([cardModule(CardEvents, false)], ROUTES),
      'external',
    ],
    [
      'событие не из modules',
      () => {
        const other = EventDef.define('board.card', {
          added: event(v.object({})),
        });
        return build(
          [BoardModuleDef],
          [...ROUTES.slice(1), route(other.added, 'all')],
        );
      },
      `${CardEvents.added.name} не из modules`,
    ],
    [
      'маршрут без exposed',
      () =>
        build([BoardModuleDef], [...ROUTES, route(CardEvents.touched, 'all')]),
      `${CardEvents.touched.name} — не exposed`,
    ],
    [
      'exposed без маршрута',
      () => build([BoardModuleDef], ROUTES.slice(0, 1)),
      `${CardEvents.closed.name} — exposed без маршрута`,
    ],
    [
      'два маршрута одному событию',
      () =>
        build([BoardModuleDef], [...ROUTES, route(CardEvents.closed, 'all')]),
      `${CardEvents.closed.name} — два маршрута`,
    ],
    [
      'F.secret в поле',
      withPayload(v.object({ password: password() })),
      'F.secret',
    ],
    [
      'F.secret вложенный',
      withPayload(
        v.object({ keys: v.array(v.object({ password: password() })) }),
      ),
      'F.secret',
    ],
    [
      'F.secret под lazy',
      withPayload(v.object({ key: v.lazy(() => password()) })),
      'F.secret',
    ],
  ])('%s', (_, run, message) => {
    expect(run).toThrow(message);
  });

  test('без маршрутов и без exposed — законно', () => {
    const events = EventDef.define('board.card', {
      touched: event(v.object({}), false),
    });
    expect(() => build([cardModule(events)], [])).not.toThrow();
  });

  test('опечатка в поле маршрута не собирается', () => {
    // @ts-expect-error — поля `ovner` у события нет
    route(CardEvents.added, ({ payload }) => ({ app: payload.ovner }));
  });
});
