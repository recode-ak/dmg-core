import { describe, expect, test } from 'bun:test';
import { feedContract } from '#core/testing/feed-contract';
import { MemoryLogger } from '#core/testing/memory-logger';
import { TempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import type { EventEnvelope } from '../events/event-envelope';
import type {
  Feed,
  FeedBatch,
  FeedCursor,
  FeedPage,
  FeedReceipt,
} from './feed.types';
import { checkBatch } from './feed-batch';
import { FeedError } from './feed-error';
import { FEED_SILENT_MS } from './limits';
import { MemoryFeed } from './memory-feed';

feedContract({
  name: 'MemoryFeed',
  open: ({ clock, logger }) => ({ feed: new MemoryFeed({ clock, logger }) }),
}).describe();

const NOW = Date.UTC(2026, 11, 26);

const envelope = (n: number, payload: object = {}): EventEnvelope => ({
  name: 'todo.task.created',
  payload,
  eventId: testUuid(n),
  occurredAt: NOW,
  aggregateId: testUuid(1),
  cause: { kind: 'request', requestId: `r-${n}` },
  correlationId: `c-${n}`,
});

const ids = (page: FeedPage): string[] =>
  page.kind === 'page'
    ? page.events.map((e) => (e.envelope as EventEnvelope).eventId)
    : [page.kind];

const batch = (n: number, run = 'run-1'): FeedBatch => ({
  run,
  events: [{ from: 'магазин', envelope: envelope(n), to: 'all' }],
});

function open(alive: readonly string[] = ['магазин']) {
  const clock = { now: NOW };
  const logger = new MemoryLogger();
  const feed = new MemoryFeed({ clock: () => clock.now, logger, alive });
  const read = (publisher = 'магазин') =>
    feed.from(publisher).read('школа', null);
  return { feed, clock, logger, read };
}

describe('MemoryFeed — издатели без отправителя', () => {
  test('из alive читается сразу и по времени не молчит', async () => {
    const { clock, read } = open();
    expect(await read()).toEqual({
      kind: 'page',
      events: [],
      next: null,
      publisher: { run: 'memory', mark: 1 },
    });
    clock.now += FEED_SILENT_MS * 100;
    expect(await read()).toMatchObject({ publisher: { mark: 2 } });
  });

  test('put — событие всем или названному, по умолчанию всем', async () => {
    const { feed, read } = open();
    await feed.put('магазин', envelope(10));
    await feed.put('магазин', envelope(11), { app: 'бот' });
    await feed.put('магазин', envelope(12), 'all');
    expect(ids(await read())).toEqual([testUuid(10), testUuid(12)]);
  });

  test('put после партии отправителя — не второй отправитель', async () => {
    const { feed, logger, read } = open();
    await feed.put('магазин', envelope(10));
    await feed.send('магазин', batch(11));
    await feed.put('магазин', envelope(12));
    expect(await read()).toMatchObject({ publisher: { run: 'run-1' } });
    expect(logger.records.filter((r) => r.message.includes('два'))).toEqual([]);
  });

  test('попрощавшийся из alive остановлен, пока не отметится', async () => {
    const { feed, read } = open();
    await feed.send('магазин', { run: 'run-1', events: [], bye: true });
    await expect(read()).rejects.toMatchObject({ reason: 'остановлен' });
    await feed.put('магазин', envelope(10));
    expect(ids(await read())).toEqual([testUuid(10)]);
  });

  test('молчание попрощавшегося не прячет: остановлен', async () => {
    const { feed, read } = open();
    await feed.send('магазин', { run: 'run-1', events: [], bye: true });
    feed.silence('магазин');
    await expect(read()).rejects.toMatchObject({ reason: 'остановлен' });
  });

  test('без logger предупреждения не пишутся, а шина работает', async () => {
    const feed = new MemoryFeed({ clock: () => NOW });
    await feed.send('магазин', {
      run: 'run-1',
      events: [
        { from: 'магазин', envelope: envelope(10), to: { app: 'никто' } },
      ],
    });
    expect(ids(await feed.from('магазин').read('никто', null))).toEqual([
      testUuid(10),
    ]);
  });

  test.each([
    ['из alive', ['магазин']],
    ['без alive', []],
  ] as const)(
    'silence, издатель %s: молчит до своей партии',
    async (_, alive) => {
      const { feed, read } = open(alive);
      await feed.send('магазин', batch(10));
      feed.silence('магазин');
      await expect(read()).rejects.toMatchObject({
        kind: 'unavailable',
        reason: 'молчит',
      });
      // Чужая партия молчащего не будит.
      await feed.send('склад', { run: 'run-1', events: [] });
      await expect(read()).rejects.toMatchObject({ reason: 'молчит' });
      await feed.send('магазин', batch(11));
      expect(ids(await read())).toEqual([testUuid(10), testUuid(11)]);
    },
  );

  test('silence до первой партии — молчит; put будит', async () => {
    const { feed, read } = open();
    feed.silence('магазин');
    await expect(read()).rejects.toMatchObject({ reason: 'молчит' });
    await feed.put('магазин', envelope(10));
    expect(ids(await read())).toEqual([testUuid(10)]);
  });
});

describe('MemoryFeed — отправитель', () => {
  /** Отправитель, что при каждом flush отдаёт следующее событие. */
  const sender = (feed: MemoryFeed) => {
    const state = { flushed: 0 };
    return {
      state,
      async flush() {
        await Bun.sleep(1);
        state.flushed += 1;
        await feed.send('магазин', batch(10 + state.flushed));
      },
    };
  };

  test('чтение сначала ждёт flush — и неизвестный издатель отвечает', async () => {
    const { feed, read } = open([]);
    const sending = sender(feed);
    feed.attach('магазин', sending);
    expect(ids(await read())).toEqual([testUuid(11)]);
    expect(ids(await read())).toEqual([testUuid(11), testUuid(12)]);
    // Чужое чтение этого отправителя не зовёт.
    await expect(read('склад')).rejects.toBeInstanceOf(FeedError);
    expect(sending.state.flushed).toBe(2);
  });

  test('событие самому читателю при его первом чтении — без предупреждения', async () => {
    const { feed, logger, read } = open([]);
    feed.attach('магазин', {
      flush: async () => {
        const item = { from: 'магазин', envelope: envelope(10) };
        const events = [{ ...item, to: { app: 'школа' } }];
        await feed.send('магазин', { run: 'run-1', events });
      },
    });
    expect(ids(await read())).toEqual([testUuid(10)]);
    expect(logger.records).toEqual([]);
  });

  test('негодный читатель — отказ без flush', async () => {
    const { feed } = open([]);
    const sending = sender(feed);
    feed.attach('магазин', sending);
    await expect(feed.from('магазин').read('', null)).rejects.toMatchObject({
      kind: 'setup',
    });
    expect(sending.state.flushed).toBe(0);
  });

  test('silence: flush не зовётся', async () => {
    const { feed, read } = open([]);
    const sending = sender(feed);
    feed.attach('магазин', sending);
    // Незнакомым attach издателя не делает.
    feed.silence('магазин');
    await expect(read()).rejects.toMatchObject({ reason: 'молчит' });
    expect(sending.state.flushed).toBe(0);
  });

  test.each([
    ['исключение', new Error('база заперта'), 'база заперта'],
    ['не Error', 'слово', 'слово'],
  ])(
    'flush бросил (%s) — FeedError с причиной: исходящие не отданы',
    async (_case, failure, text) => {
      const { feed, read } = open();
      feed.attach('магазин', { flush: () => Promise.reject(failure) });
      await expect(read()).rejects.toMatchObject({
        name: 'FeedError',
        kind: 'unavailable',
        reason: `исходящие не отданы: ${text}`,
      });
    },
  );

  test('flush бросил FeedError — наружу как есть', async () => {
    const { feed, read } = open();
    const failure = new FeedError('setup', 'шина не приняла');
    feed.attach('магазин', { flush: () => Promise.reject(failure) });
    await expect(read()).rejects.toBe(failure);
  });
});

describe('отказ настройки называет причину', () => {
  const item = { from: 'магазин', envelope: envelope(10), to: 'all' } as const;
  const noId = { ...item, envelope: { ...envelope(10), eventId: '' } };

  test.each([
    ['', 'run-1', [], 'имя приложения пусто'],
    [7, 'run-1', [], 'имя приложения пусто'],
    ['магазин', '', [], 'магазин: запуск пуст'],
    ['магазин', 7, [], 'магазин: запуск пуст'],
    ['склад', 'run-1', [item], 'склад: в партии событие другого издателя'],
    ['магазин', 'run-1', [noId], 'магазин: событие без eventId'],
  ])('партия %p, запуск %p', async (app, run, events, reason) => {
    const { feed } = open();
    await expect(
      feed.send(app as string, { run: run as string, events }),
    ).rejects.toMatchObject({ kind: 'setup', reason });
  });

  test.each([
    ['', 'имя читателя пусто'],
    ['магазин', 'магазин читает сам себя'],
  ])('читатель %p', async (app, reason) => {
    const { feed } = open();
    await expect(feed.from('магазин').read(app)).rejects.toMatchObject({
      kind: 'setup',
      reason,
    });
  });

  test('предупреждение — от шины', async () => {
    const { feed, logger } = open();
    await feed.put('магазин', envelope(10), { app: 'никто' });
    expect(logger.records).toEqual([
      {
        level: 'warn',
        source: 'feed',
        message: 'Приложение никто ещё не подключалось; проверьте имя',
        meta: { app: 'никто' },
      },
    ]);
  });
});

describe('MemoryFeed — неверное объявление', () => {
  test('put не из alive — исключение, ничего не записано', async () => {
    const { feed, read } = open([]);
    await expect(feed.put('магазин', envelope(10))).rejects.toThrow(
      'MemoryFeed: издатель магазин не назван в alive',
    );
    await expect(read()).rejects.toBeInstanceOf(FeedError);
  });

  test('put негодного события — исключение с причиной', async () => {
    const { feed } = open();
    await expect(
      feed.put('магазин', envelope(10, { size: 1n })),
    ).rejects.toThrow(
      `MemoryFeed: событие ${testUuid(10)} не принято: не записать в JSON`,
    );
  });

  test('silence незнакомого — исключение', () => {
    const { feed } = open();
    expect(() => feed.silence('склад')).toThrow(
      'MemoryFeed: silence незнакомого издателя склад',
    );
  });

  test('второй attach на имя — исключение', () => {
    const { feed } = open();
    const sender = { flush: async () => {} };
    feed.attach('магазин', sender);
    expect(() => feed.attach('магазин', sender)).toThrow(
      'MemoryFeed: второй attach издателя магазин',
    );
    feed.attach('склад', sender);
  });
});

/** Номера случаев контракта, на которых шина-мутант краснеет. */
async function failed(broken: (feed: MemoryFeed) => Feed): Promise<string[]> {
  const contract = feedContract({
    name: 'мутант',
    open: ({ clock, logger }) => ({
      feed: broken(new MemoryFeed({ clock, logger })),
    }),
  });
  const red: string[] = [];
  for (const scenario of contract.scenarios()) {
    using dir = TempDir.create();
    await scenario.run(dir).catch(() => red.push(scenario.name.split(' ')[0]!));
  }
  return red;
}

const paging = (
  feed: MemoryFeed,
  change: (page: FeedPage) => FeedPage,
): Feed => ({
  send: (app, sent) => feed.send(app, sent),
  from: (publisher) => ({
    read: async (app, after) =>
      change(await feed.from(publisher).read(app, after)),
  }),
});

describe('контракт шины ловит поломки', () => {
  test('eventId без единственности — случай 2', async () => {
    let copy = 0;
    const red = await failed((feed) => {
      const seen = new Set<string>();
      return {
        from: (publisher) => feed.from(publisher),
        send: (app, sent) =>
          feed.send(app, {
            ...sent,
            events: sent.events.map((event) => {
              const { eventId } = event.envelope;
              if (!seen.has(eventId)) {
                seen.add(eventId);
                return event;
              }
              const other = `${eventId}-${++copy}`;
              return {
                ...event,
                envelope: { ...event.envelope, eventId: other },
              };
            }),
          }),
      };
    });
    expect(red).toContain('2');
  });

  test('отметка стоит — случай 7', async () => {
    const red = await failed((feed) =>
      paging(feed, (page) => ({
        ...page,
        publisher: page.publisher && { ...page.publisher, mark: 1 },
      })),
    );
    expect(red).toContain('7');
  });

  test('прощание слышно от любого — случай 7', async () => {
    const red = await failed((feed) => {
      const current = new Map<string, string>();
      return {
        from: (publisher) => feed.from(publisher),
        send: (app, sent) => {
          if (sent.bye !== true) {
            if (!current.has(app) || sent.run === 'run-2') {
              current.set(app, sent.run);
            }
            return feed.send(app, sent);
          }
          return feed.send(app, {
            ...sent,
            run: current.get(app) ?? sent.run,
          });
        },
      };
    });
    expect(red).toEqual(['7']);
  });

  test('молчащий отдаёт страницу — случай 6', async () => {
    const red = await failed((feed) => ({
      send: (app, sent) => feed.send(app, sent),
      from: (publisher) => ({
        read: (app, after) =>
          feed
            .from(publisher)
            .read(app, after)
            .catch((error: unknown) => {
              if ((error as FeedError).reason !== 'молчит') throw error;
              return {
                kind: 'page' as const,
                events: [],
                next: null,
                publisher: { run: 'run-1', mark: 1 },
              };
            }),
      }),
    }));
    expect(red).toEqual(['6', '6а', '7']);
  });

  test('негодное событие роняет партию — случай 5', async () => {
    const red = await failed((feed) => ({
      from: (publisher) => feed.from(publisher),
      send: async (app, sent) => {
        const { refused } = checkBatch(app, sent);
        if (refused.length > 0) throw new Error(refused[0]!.reason);
        return feed.send(app, sent);
      },
    }));
    expect(red).toEqual(['5']);
  });

  test('виден чужой издатель — случай 3', async () => {
    const red = await failed((feed) => ({
      send: (app, sent) => feed.send(app, sent),
      from: (publisher) => ({
        read: async (app, after) => {
          const page = await feed.from(publisher).read(app, after);
          if (page.kind !== 'page' || after === undefined) return page;
          const other = await feed
            .from('склад')
            .read(app, after)
            .catch(() => undefined);
          if (other?.kind !== 'page') return page;
          const events = [...page.events, ...other.events];
          return { ...page, events: events.sort((a, b) => a.seq - b.seq) };
        },
      }),
    }));
    expect(red).toContain('3');
  });

  test('партия по одному — случай 1.4', async () => {
    const red = await failed((feed) => ({
      from: (publisher) => feed.from(publisher),
      send: async (app, sent) => {
        const refused: FeedReceipt['refused'][number][] = [];
        if (sent.events.length === 0) return feed.send(app, sent);
        for (const event of sent.events) {
          const receipt = await feed.send(app, { ...sent, events: [event] });
          refused.push(...receipt.refused);
        }
        return { refused };
      },
    }));
    expect(red).toContain('1.4');
  });

  test.each([
    ['с нуля', 1],
    ['дробные', -0.5],
  ])('номера %s — случай 1.2а', async (_, shift) => {
    const lower = (cursor: FeedCursor | null) =>
      cursor && { ...cursor, seq: cursor.seq - shift };
    const red = await failed((feed) => ({
      send: (app, sent) => feed.send(app, sent),
      from: (publisher) => ({
        read: async (app, after) => {
          const asked = after && { ...after, seq: after.seq + shift };
          const page = await feed.from(publisher).read(app, asked);
          if (page.kind === 'lost') return { ...page, head: lower(page.head) };
          return {
            ...page,
            events: page.events.map((e) => ({ ...e, seq: e.seq - shift })),
            next: lower(page.next),
          };
        },
      }),
    }));
    expect(red.filter((name) => name.startsWith('1.'))).toEqual(['1.2а']);
  });

  test('адресат не различается — случаи 1.7 и 1.8а', async () => {
    const red = await failed((feed) => ({
      from: (publisher) => feed.from(publisher),
      send: (app, sent) =>
        feed.send(app, {
          ...sent,
          events: sent.events.map((e) => ({ ...e, to: 'all' as const })),
        }),
    }));
    expect(red.filter((name) => name.startsWith('1.'))).toEqual([
      '1.7',
      '1.8а',
    ]);
  });

  test('вместо lost — пустая страница: случаи 1.11…1.14а', async () => {
    const red = await failed((feed) =>
      paging(feed, (page) =>
        page.kind === 'lost'
          ? {
              kind: 'page',
              events: [],
              next: page.head,
              publisher: page.publisher,
            }
          : page,
      ),
    );
    expect(red.filter((name) => name.startsWith('1.'))).toEqual([
      '1.11',
      '1.12',
      '1.12а',
      '1.13',
      '1.14а',
    ]);
  });

  test('next всегда конец журнала — пропуск на второй странице', async () => {
    const red = await failed((feed) => ({
      send: (app, sent) => feed.send(app, sent),
      from: (publisher) => ({
        read: async (app, after) => {
          const page = await feed.from(publisher).read(app, after);
          const head = await feed.from(publisher).read(app);
          return page.kind === 'page' && head.kind === 'page'
            ? { ...page, next: head.next }
            : page;
        },
      }),
    }));
    expect(red).toContain('1.3');
    expect(red).toContain('1.16');
  });
});

describe('контракт шины: случаи порта читателя и закрытие открытого', () => {
  test('случаи порта читателя — все, под прежними номерами', () => {
    const names = feedContract({
      name: 'счёт',
      open: ({ clock }) => ({ feed: new MemoryFeed({ clock }) }),
    })
      .scenarios()
      .map((scenario) => scenario.name.split(' ')[0]!)
      .filter((number) => number.startsWith('1.'));

    expect(names).toEqual(
      [
        '1',
        '2',
        '2а',
        '3',
        '5',
        '6',
        '7',
        '8',
        '8а',
        '9',
        '10',
        '11',
        '12',
        '12а',
        '13',
        '13а',
        '14',
        '15',
        '17',
        '4',
        '14а',
        '16',
        '16а',
      ].map((number) => `1.${number}`),
    );
  });

  test('в каждом случае, и когда случай упал', async () => {
    let opened = 0;
    let closed = 0;
    const contract = feedContract({
      name: 'с закрытием',
      open: ({ clock }) => {
        opened += 1;
        const feed = new MemoryFeed({ clock });
        return {
          // Запись не проходит: случаи с записью падают.
          feed: {
            from: (publisher) => feed.from(publisher),
            // Отметка издателя проходит: иначе не читал бы никто.
            send: (app, sent) =>
              sent.events.length === 0
                ? feed.send(app, sent)
                : Promise.reject(new Error('нет записи')),
          },
          close: async () => {
            await Bun.sleep(0);
            closed += 1;
          },
        };
      },
    });
    let red = 0;
    for (const scenario of contract.scenarios()) {
      using dir = TempDir.create();
      await scenario.run(dir).catch(() => {
        red += 1;
      });
      expect(closed).toBe(opened);
    }
    expect(red).toBeGreaterThan(0);
    expect(opened).toBe(contract.scenarios().length);
  });
});
