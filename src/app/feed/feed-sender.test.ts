import { Database } from 'bun:sqlite';
import { describe, expect, spyOn, test } from 'bun:test';
import { EventDef } from '#core/domain/events/event-def';
import { MemoryLogger } from '#core/testing/memory-logger';
import { useTempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import { until } from '#core/testing/until';
import type { EventEnvelope } from '../events/event-envelope';
import { FeedEndpoint } from '../remote/feed-endpoint';
import { SqliteFeed } from '../sqlite/sqlite-feed';
import { SqliteStore } from '../sqlite/sqlite-store';
import {
  AT,
  ContractEvents,
  ContractModuleDef,
  envelope,
  event,
  moduleOf,
  RecEvents,
  rows,
  ShopModuleDef,
} from '../sqlite/sqlite-store.test-kit';
import type {
  Feed,
  FeedBatch,
  FeedCursor,
  FeedPage,
  FeedReceipt,
  FeedRoutes,
  Outgoing,
} from './feed.types';
import { FeedError } from './feed-error';
import { gate } from './feed-reader.test-kit';
import { FeedSender, SENDER_TIMES } from './feed-sender';
import { HttpFeed } from './http-feed';
import { FEED_EVENT_BYTES, FEED_SILENT_MS } from './limits';
import { listen } from './listen.test-kit';
import { MemoryFeed } from './memory-feed';
import { route } from './route';

const APP = 'shop';
const outgoing: FeedRoutes = {
  modules: [ContractModuleDef],
  routes: [
    route(ContractEvents.changed, 'all'),
    route(ContractEvents.closed, 'all'),
  ],
};
const nothing: FeedRoutes = { modules: [], routes: [] };

/** Значение поля: ни в причине, ни в логе его быть не должно. */
const SECRET = 'Иванова';

/** Исход события выбирается его текстом. */
const byText: FeedRoutes = {
  modules: [ContractModuleDef],
  routes: [
    route(ContractEvents.changed, ({ payload }) => {
      if (payload.text.startsWith('мимо')) return null;
      if (payload.text.startsWith('бросить')) throw new TypeError(SECRET);
      if (payload.text.startsWith('адрес')) return { app: 'school' };
      if (payload.text.startsWith('кривой')) return { app: '' };
      if (payload.text.startsWith('пусто')) return undefined as never;
      return 'all';
    }),
    route(ContractEvents.closed, 'all'),
  ],
};

const dir = useTempDir('feed-sender-');

const base = (
  name: string,
  spec: Partial<ConstructorParameters<typeof SqliteStore>[0]> = {},
) =>
  new SqliteStore({
    path: dir().file(name),
    modules: [ShopModuleDef],
    clock: () => AT,
    outgoing,
    ...spec,
  });

const silent: Feed = new MemoryFeed({ clock: () => AT });

const changed = (n: number, text = 'задача', at = AT) =>
  envelope(n, text, RecEvents.changed.name, 1, at);

const write = (store: SqliteStore, ...events: EventEnvelope[]) =>
  store.commit([], events);

const statuses = (path: string) =>
  rows<{ id: string; status: string; reason: string | null }>(
    path,
    'SELECT event_id AS id, status, reason FROM dmg_event ORDER BY seq',
  );

/** Шина в памяти, чьи партии видны тесту и ответ можно подменить. */
function bus() {
  const memory = new MemoryFeed({ clock: () => AT });
  const batches: FeedBatch[] = [];
  const control: {
    answer?: (batch: FeedBatch) => Promise<FeedReceipt | undefined>;
  } = {};
  const feed: Feed = {
    async send(app, batch) {
      batches.push(batch);
      return (await control.answer?.(batch)) ?? memory.send(app, batch);
    },
    from: (publisher) => memory.from(publisher),
  };
  /** `eventId` отправленных партиями, пустые партии не в счёт. */
  const parts = () =>
    batches
      .filter((b) => b.events.length > 0)
      .map((b) => b.events.map((e) => e.envelope.eventId));
  return { feed, memory, batches, control, parts };
}

function senderOf(
  feed: Feed,
  stores: readonly Outgoing[],
  { logger = new MemoryLogger(), times = TIMES } = {},
) {
  const sender = new FeedSender(
    {
      app: APP,
      feed,
      stores,
      api: { defs: [ShopModuleDef] },
      logger,
      clock: () => AT,
    },
    times,
  );
  return Object.assign(sender, { logger });
}

/** Отметки — только первая: прочие тест заказывает сам. */
const TIMES = { pollMs: 5, markMs: 60_000, downMs: 20 };
/** Пауза, которой тест не дождётся. */
const NEVER = 3_600_000;

const logged = (logger: MemoryLogger) =>
  logger.records.map((r) => [r.level, r.source, r.message, r.meta] as const);

describe('FeedSender: исходы событий', () => {
  test('нет маршрута и null — own; брошенное и негодное — refused; прочие ушли', async () => {
    const { feed, batches } = bus();
    const file = () => dir().file('a.db');
    await write(
      base('a.db', { outgoing: byText }),
      changed(1, 'мимо'),
      changed(2, `бросить ${SECRET}`),
      changed(3, `кривой ${SECRET}`),
      changed(4, SECRET.repeat(20_000)),
      changed(5, 'адрес'),
      changed(6),
    );
    const sender = senderOf(feed, [base('a.db', { outgoing: byText })]);

    await sender.flush();

    expect(statuses(file())).toEqual([
      { id: testUuid(1), status: 'own', reason: null },
      {
        id: testUuid(2),
        status: 'refused',
        reason: 'маршрут бросил TypeError',
      },
      {
        id: testUuid(3),
        status: 'refused',
        reason: 'незнакомый вид адресата',
      },
      { id: testUuid(4), status: 'refused', reason: 'больше 256 КиБ' },
      { id: testUuid(5), status: 'sent', reason: null },
      { id: testUuid(6), status: 'sent', reason: null },
    ]);
    expect(batches.flatMap((b) => b.events.map((e) => e.to))).toEqual([
      { app: 'school' },
      'all',
    ]);
    const refused = (n: number, reason: string) =>
      [
        'error',
        'feed-sender',
        `Событие shop.rec.changed не отдано: ${reason}`,
        { event: 'shop.rec.changed', eventId: testUuid(n), reason },
      ] as const;
    expect(logged(sender.logger)).toEqual([
      refused(2, 'маршрут бросил TypeError'),
      refused(3, 'незнакомый вид адресата'),
      refused(4, 'больше 256 КиБ'),
    ]);
    expect(JSON.stringify(sender.logger.records)).not.toContain(SECRET);
  });

  test('маршрут вернул undefined — refused, а не всем', async () => {
    const { feed, batches } = bus();
    await write(base('a.db', { outgoing: byText }), changed(1, 'пусто'));

    await senderOf(feed, [base('a.db', { outgoing: byText })]).flush();

    expect(statuses(dir().file('a.db'))).toEqual([
      {
        id: testUuid(1),
        status: 'refused',
        reason: 'незнакомый вид адресата',
      },
    ]);
    expect(batches.flatMap((b) => b.events)).toEqual([]);
  });

  test('own и refused отмечены, и когда шина не принимает', async () => {
    const { feed, control } = bus();
    control.answer = async () => {
      throw new FeedError('unavailable', 'нет ответа');
    };
    await write(
      base('a.db', { outgoing: byText }),
      changed(1, 'мимо'),
      changed(2, 'бросить'),
      changed(3),
    );
    const sender = senderOf(feed, [base('a.db', { outgoing: byText })]);

    await expect(sender.flush()).rejects.toThrow('нет ответа');

    expect(states()).toEqual(['own', 'refused', 'new']);
  });

  test('событие, переставшее быть exposed после записи, — own', async () => {
    const now = moduleOf(
      EventDef.define('shop.rec', {
        changed: event(RecEvents.changed.payload),
        closed: event(RecEvents.closed.payload, false),
      }),
    );
    const given = EventDef.define('shop.rec', {
      changed: event(RecEvents.changed.payload),
    });
    const contract = moduleOf(given, true);
    await write(
      base('a.db'),
      envelope(1, 'задача', RecEvents.closed.name),
      changed(2),
    );
    const { feed } = bus();
    const store = base('a.db', {
      modules: [now.module],
      outgoing: {
        modules: [contract.module],
        routes: [route(given.changed, 'all')],
      },
    });

    await new FeedSender({
      app: APP,
      feed,
      stores: [store],
      api: { defs: [now.module] },
      logger: new MemoryLogger(),
      clock: () => AT,
    }).flush();

    expect(statuses(dir().file('a.db')).map((r) => r.status)).toEqual([
      'own',
      'sent',
    ]);
  });
});

describe('FeedSender: порядок и партии', () => {
  test('внутри базы — по номеру, даже если время идёт назад', async () => {
    const { feed, parts } = bus();
    await write(
      base('a.db'),
      changed(1, 'задача', AT + 3),
      changed(2, 'задача', AT + 1),
      changed(3, 'задача', AT + 2),
    );
    await write(base('b.db'), changed(4, 'задача', AT + 2));

    await senderOf(feed, [base('a.db'), base('b.db')]).flush();

    expect(parts()).toEqual([
      [testUuid(4), testUuid(1), testUuid(2), testUuid(3)],
    ]);
  });

  test('поровну по времени — базы, названной раньше', async () => {
    const { feed, parts } = bus();
    await write(base('a.db'), changed(1));
    await write(base('b.db'), changed(2));

    await senderOf(feed, [base('b.db'), base('a.db')]).flush();

    expect(parts()).toEqual([[testUuid(2), testUuid(1)]]);
  });

  const many = (from: number, count: number, text = 'задача') =>
    Array.from({ length: count }, (_, i) =>
      changed(from + i, text, AT + from + i),
    );

  test('150 событий одной базы и одно другой посередине', async () => {
    const { feed, parts } = bus();
    const first = many(1, 150);
    await write(base('a.db'), ...first);
    await write(base('b.db'), changed(900, 'задача', AT + 120.5));

    await senderOf(feed, [base('a.db'), base('b.db')]).flush();

    const expected = first.map((e) => e.eventId);
    expected.splice(120, 0, testUuid(900));
    expect(parts().flat()).toEqual(expected);
  });

  test('вычитанная до конца страница базы не пускает соседа вперёд', async () => {
    const { feed, parts } = bus();
    // Почти вся страница первой базы — `own`: партия ею не наполняется.
    await write(
      base('a.db', { outgoing: byText }),
      ...many(1, 100, 'мимо'),
      changed(101, 'задача', AT + 101),
    );
    await write(base('b.db'), changed(900, 'задача', AT + 500));

    await senderOf(feed, [
      base('a.db', { outgoing: byText }),
      base('b.db'),
    ]).flush();

    expect(parts().flat()).toEqual([testUuid(101), testUuid(900)]);
  });

  test('101 событие — две партии', async () => {
    const { feed, parts } = bus();
    await write(base('a.db'), ...many(1, 101));

    await senderOf(feed, [base('a.db')]).flush();

    expect(parts().map((p) => p.length)).toEqual([100, 1]);
  });

  test('в партии не больше мегабайта конвертов', async () => {
    const { feed, parts } = bus();
    await write(base('a.db'), ...many(1, 6, 'x'.repeat(200 * 1024)));

    await senderOf(feed, [base('a.db')]).flush();

    expect(parts().map((p) => p.length)).toEqual([5, 1]);
  });

  test('ровно мегабайт конвертов — одна партия', async () => {
    const { feed, parts } = bus();
    const size = (e: EventEnvelope) => Buffer.byteLength(JSON.stringify(e));
    const exact = (n: number) =>
      changed(n, 'x'.repeat(FEED_EVENT_BYTES - size(changed(n, ''))));
    await write(base('a.db'), exact(1), exact(2), exact(3), exact(4));

    await senderOf(feed, [base('a.db')]).flush();

    expect(parts().map((p) => p.length)).toEqual([4]);
  });

  test('100 событий по 200 КиБ доходят все и по порядку', async () => {
    const { feed, parts } = bus();
    const events = many(1, 100, 'x'.repeat(200 * 1024));
    await write(base('a.db'), ...events);

    await senderOf(feed, [base('a.db')]).flush();

    expect(parts().flat()).toEqual(events.map((e) => e.eventId));
  }, 60_000);
});

const ids = (...n: number[]) => n.map((i) => testUuid(i));
const states = () => statuses(dir().file('a.db')).map((r) => r.status);
const writeThree = () =>
  write(base('a.db'), changed(1), changed(2), changed(3));

describe('FeedSender: квитанция шины', () => {
  test.each([
    ['длинная причина обрезается', 'п'.repeat(10_000), 'п'.repeat(200)],
    ['пустая', '', 'шина отказала без причины'],
  ])('отказана часть; %s', async (_, given, reason) => {
    const { feed, control } = bus();
    control.answer = async () => ({
      refused: [{ eventId: testUuid(2), reason: given }],
    });
    await writeThree();
    const sender = senderOf(feed, [base('a.db')]);

    await sender.flush();

    expect(statuses(dir().file('a.db'))).toEqual([
      { id: testUuid(1), status: 'sent', reason: null },
      { id: testUuid(2), status: 'refused', reason },
      { id: testUuid(3), status: 'sent', reason: null },
    ]);
    expect(logged(sender.logger)).toEqual([
      [
        'error',
        'feed-sender',
        `Событие shop.rec.changed не отдано: ${reason}`,
        { event: 'shop.rec.changed', eventId: testUuid(2), reason },
      ],
    ]);
  });
});

const tooLarge = () => new FeedError('tooLarge', 'запрос больше предела (413)');

describe('FeedSender: tooLarge', () => {
  test('партия делится до проходящей, порядок цел', async () => {
    const { feed, control, memory } = bus();
    const passed: string[] = [];
    control.answer = async (batch) => {
      if (batch.events.length > 3) throw tooLarge();
      passed.push(...batch.events.map((e) => e.envelope.eventId));
      return memory.send(APP, batch);
    };
    const events = Array.from({ length: 10 }, (_, i) => changed(i + 1));
    await write(base('a.db'), ...events);
    const sender = senderOf(feed, [base('a.db')]);

    await sender.flush();

    expect(passed).toEqual(events.map((e) => e.eventId));
    expect(new Set(states())).toEqual(new Set(['sent']));
    expect(sender.logger.records).toEqual([]);
  });

  test('после удачной отправки предел растёт вдвое, до 100', async () => {
    const { feed, control, batches } = bus();
    control.answer = async () => {
      if (batches.length <= 2) throw tooLarge();
      return undefined;
    };
    await write(
      base('a.db'),
      ...Array.from({ length: 350 }, (_, i) => changed(i + 1)),
    );

    await senderOf(feed, [base('a.db')]).flush();

    expect(batches.map((b) => b.events.length)).toEqual([
      100, 50, 25, 50, 100, 100, 75,
    ]);
  }, 60_000);

  test('одно событие не проходит — refused, соседи ушли', async () => {
    const { feed, control } = bus();
    control.answer = async (batch) => {
      if (batch.events.some((e) => e.envelope.eventId === testUuid(2))) {
        throw tooLarge();
      }
      return undefined;
    };
    await writeThree();

    await senderOf(feed, [base('a.db')]).flush();

    expect(statuses(dir().file('a.db'))).toEqual([
      { id: testUuid(1), status: 'sent', reason: null },
      {
        id: testUuid(2),
        status: 'refused',
        reason: 'запрос больше предела шины',
      },
      { id: testUuid(3), status: 'sent', reason: null },
    ]);
  });

  test('не прошло одно-единственное — flush() всё равно отмечается', async () => {
    const { feed, control, batches } = bus();
    const sender = senderOf(feed, [base('a.db')]);
    await sender.flush();
    control.answer = async (batch) => {
      if (batch.events.length > 0) throw tooLarge();
      return undefined;
    };
    await write(base('a.db'), changed(1));

    await sender.flush();

    expect(batches.map((b) => b.events.length)).toEqual([0, 1, 0]);
  });

  test('пустая партия не проходит — отказ наружу', async () => {
    const { feed, control } = bus();
    control.answer = async () => {
      throw tooLarge();
    };

    await expect(senderOf(feed, [base('a.db')]).flush()).rejects.toThrow(
      'запрос больше предела (413)',
    );
  });
});

describe('FeedSender: перерыв', () => {
  test.each([
    ['setup', new FeedError('setup', 'по адресу нет шины (404)'), 'error'],
    ['unavailable', new FeedError('unavailable', 'нет ответа'), 'warn'],
    ['чужое исключение', new TypeError(SECRET), 'warn'],
    ['tooLarge пустой партии', tooLarge(), 'error'],
  ] as const)(
    '%s — две записи, события ждут и уходят по порядку',
    async (name, thrown, level) => {
      const { feed, control, batches, parts } = bus();
      let down = true;
      control.answer = async () => {
        if (down) throw thrown;
        return undefined;
      };
      const empty = name.startsWith('tooLarge');
      if (!empty) await writeThree();
      const sender = senderOf(feed, [base('a.db')]);
      const reason = thrown instanceof FeedError ? thrown.reason : 'TypeError';

      sender.start();
      try {
        await until(() => batches.length >= 3);
        const waiting = states();
        const said = logged(sender.logger);
        down = false;
        await until(
          () => sender.logger.records.length === 2,
          () => 'запись о восстановлении',
        );
        if (!empty) {
          await until(
            () => states().every((x) => x === 'sent'),
            () => 'отправка накопленного',
          );
        }

        expect(waiting).toEqual(empty ? [] : ['new', 'new', 'new']);
        expect(said).toEqual([
          [
            level,
            'feed-sender',
            `Шина не принимает события: ${reason}`,
            { app: APP, reason },
          ],
        ]);
        expect(logged(sender.logger)[1]).toEqual([
          'info',
          'feed-sender',
          'Шина снова принимает события',
          { app: APP, ms: 0 },
        ]);
        expect(JSON.stringify(sender.logger.records)).not.toContain(SECRET);
        if (!empty) expect(parts().at(-1)).toEqual(ids(1, 2, 3));
      } finally {
        await sender.stop();
      }
    },
  );
});

/** Отправитель запущен — и остановлен, чем бы случай ни кончился. */
async function running(
  sender: ReturnType<typeof senderOf>,
  body: () => Promise<void>,
) {
  sender.start();
  try {
    await body();
  } finally {
    await sender.stop();
  }
}

describe('FeedSender: отметки', () => {
  test('первая сразу, без событий — не чаще markMs, run один', async () => {
    const { feed, control, batches } = bus();
    const at: number[] = [];
    control.answer = async () => {
      at.push(performance.now());
      return undefined;
    };
    const sender = senderOf(feed, [base('a.db')], {
      times: { ...TIMES, markMs: 40 },
    });

    await running(sender, () => until(() => at.length >= 3));

    const marks = batches.filter((b) => !b.bye);
    expect(marks.every((b) => b.events.length === 0)).toBe(true);
    expect(new Set(batches.map((b) => b.run)).size).toBe(1);
    const [first = 0, second = 0, third = 0] = at;
    // Таймер и часы округляют по-своему: миллисекунда запаса.
    expect(second - first).toBeGreaterThanOrEqual(39);
    expect(third - second).toBeGreaterThanOrEqual(39);
  });

  test('первый шаг с одними own-событиями отмечается; у нового экземпляра свой run', async () => {
    const { feed, batches } = bus();
    await write(base('a.db', { outgoing: byText }), changed(1, 'мимо'));

    await senderOf(feed, [base('a.db', { outgoing: byText })]).flush();
    await senderOf(feed, [base('a.db')]).flush();

    expect(batches.map((b) => b.events)).toEqual([[], []]);
    expect(new Set(batches.map((b) => b.run)).size).toBe(2);
  });

  test('flush() без отправок каждый раз отмечается', async () => {
    const { feed, batches } = bus();
    const sender = senderOf(feed, [base('a.db')]);

    await sender.flush();
    await sender.flush();
    await write(base('a.db'), changed(1));
    await sender.flush();

    expect(batches.map((b) => b.events.length)).toEqual([0, 0, 1]);
  });
});

describe('FeedSender: start() и stop()', () => {
  test('посреди отправки — ответ отмечен, затем прощание', async () => {
    const { feed, control, batches } = bus();
    const answer = gate();
    control.answer = async (batch) => {
      if (batch.events.length > 0) await answer.opened;
      return undefined;
    };
    await writeThree();
    const sender = senderOf(feed, [base('a.db')]);
    sender.start();
    await until(() => batches.length === 1);

    let stopped = false;
    const stopping = sender.stop().then(() => {
      stopped = true;
    });
    await Bun.sleep(20);
    expect([stopped, batches.length]).toEqual([false, 1]);
    answer.open();
    await stopping;

    expect(states()).toEqual(['sent', 'sent', 'sent']);
    expect(batches.map((b) => [b.events.length, b.bye])).toEqual([
      [3, undefined],
      [0, true],
    ]);
  });

  test('в паузе — сразу; повторный — тот же, прощание одно', async () => {
    const { feed, batches } = bus();
    const sender = senderOf(feed, [base('a.db')], {
      times: { pollMs: NEVER, markMs: NEVER, downMs: NEVER },
    });
    sender.start();
    await until(() => batches.length === 1);

    // Ждала бы паузу — тест не кончился бы; новых пауз остановка не заводит.
    using set = spyOn(globalThis, 'setTimeout');
    using slept = spyOn(Bun, 'sleep');
    const stopping = sender.stop();
    expect(sender.stop()).toBe(stopping);
    await stopping;
    expect(set).not.toHaveBeenCalled();
    expect(slept).not.toHaveBeenCalled();

    expect(batches.map((b) => b.bye)).toEqual([undefined, true]);
  });

  test('шина лежит на прощании — не бросает, запись перерыва', async () => {
    const { feed, control } = bus();
    const sender = senderOf(feed, [base('a.db')]);
    await sender.flush();
    control.answer = async () => {
      throw new FeedError('unavailable', 'нет ответа');
    };

    await sender.stop();

    expect(logged(sender.logger)).toEqual([
      [
        'warn',
        'feed-sender',
        'Шина не принимает события: нет ответа',
        { app: APP, reason: 'нет ответа' },
      ],
    ]);
  });

  test('ни одной отправки не пробовали — прощания нет', async () => {
    const { feed, batches } = bus();

    await senderOf(feed, [base('a.db')]).stop();

    expect(batches).toEqual([]);
  });

  test('start() — раз и не после stop()', async () => {
    const { feed } = bus();
    const started = senderOf(feed, [base('a.db')]);
    const stopped = senderOf(feed, [base('a.db')]);
    const once = 'FeedSender: start() — один раз и не после stop()';
    await stopped.stop();

    await running(started, async () => {
      expect(() => started.start()).toThrow(once);
    });
    expect(() => started.start()).toThrow(once);
    expect(() => stopped.start()).toThrow(once);
  });
});

describe('FeedSender: flush()', () => {
  test('сбой шины — наружу, событие ждёт, записи нет', async () => {
    const { feed, control } = bus();
    const thrown = new FeedError('unavailable', 'нет ответа');
    control.answer = async () => {
      throw thrown;
    };
    await write(base('a.db'), changed(1));
    const sender = senderOf(feed, [base('a.db')]);

    await expect(sender.flush()).rejects.toBe(thrown);

    expect(states()).toEqual(['new']);
    expect(sender.logger.records).toEqual([]);
  });

  test('рядом с циклом и другим flush() событие не уходит дважды', async () => {
    const { feed, control, parts } = bus();
    control.answer = async () => {
      await Bun.sleep(2);
      return undefined;
    };
    const events = Array.from({ length: 250 }, (_, i) => changed(i + 1));
    await write(base('a.db'), ...events);
    const sender = senderOf(feed, [base('a.db')]);

    await running(sender, async () => {
      await Promise.all([sender.flush(), sender.flush()]);
    });

    expect(parts().flat()).toEqual(events.map((e) => e.eventId));
  }, 60_000);

  test('после stop() шина не позвана', async () => {
    const { feed, batches } = bus();
    await write(base('a.db'), changed(1));
    const sender = senderOf(feed, [base('a.db')]);
    await sender.stop();

    await sender.flush();

    expect(batches).toEqual([]);
    expect(states()).toEqual(['new']);
  });

  test('stop(), пока цикл ждёт за flush(), — шага у цикла нет', async () => {
    const { feed, control, batches } = bus();
    const answer = gate();
    control.answer = async (batch) => {
      if (batch.events.length > 0) await answer.opened;
      return undefined;
    };
    await write(
      base('a.db'),
      ...Array.from({ length: 150 }, (_, i) => changed(i + 1)),
    );
    const sender = senderOf(feed, [base('a.db')]);
    const flushing = sender.flush();
    await until(() => batches.length === 1);
    sender.start();

    const stopping = sender.stop();
    answer.open();
    await Promise.all([flushing, stopping]);

    expect(batches.map((b) => b.events.length)).toEqual([100, 0]);
  });

  test('stop() посреди flush() — дальше партий нет, затем прощание', async () => {
    const { feed, control, batches } = bus();
    const answer = gate();
    control.answer = async (batch) => {
      if (batch.events.length > 0) await answer.opened;
      return undefined;
    };
    await write(
      base('a.db'),
      ...Array.from({ length: 150 }, (_, i) => changed(i + 1)),
    );
    const sender = senderOf(feed, [base('a.db')]);
    const flushing = sender.flush();
    await until(() => batches.length === 1);

    const stopping = sender.stop();
    answer.open();
    await Promise.all([flushing, stopping]);

    expect(batches.map((b) => [b.events.length, b.bye])).toEqual([
      [100, undefined],
      [0, true],
    ]);
  });

  test('MemoryFeed.attach: чтение соседа видит записанное; после stop() — «остановлен»', async () => {
    const memory = new MemoryFeed({ clock: () => AT });
    const store = base('a.db');
    const sender = senderOf(memory, [store]);
    memory.attach(APP, sender);
    await write(store, changed(1));

    const page = await memory.from(APP).read('school', null);
    await sender.stop();

    expect(page.kind === 'page' && page.events.length).toBe(1);
    await expect(memory.from(APP).read('school', null)).rejects.toThrow(
      'остановлен',
    );
  });
});

/** `eventId` всего журнала издателя; он уже попрощался — читаем вживую. */
async function readAll(memory: MemoryFeed): Promise<string[]> {
  const found: string[] = [];
  let after: FeedCursor | null = null;
  for (;;) {
    const page: FeedPage = await memory.from(APP).read('school', after);
    if (page.kind !== 'page' || page.events.length === 0) return found;
    found.push(
      ...page.events.map((e) => (e.envelope as EventEnvelope).eventId),
    );
    after = page.next;
  }
}

/** База, чья отметка по приказу отказывает. */
function locked(store: Outgoing) {
  const control = { mark: false };
  const flaky: Outgoing = {
    modules: store.modules,
    outgoing: store.outgoing,
    pending: (limit) => store.pending(limit),
    mark: async (marks) => {
      if (control.mark) throw new Error('database is locked');
      return store.mark(marks);
    },
    resend: (eventId) => store.resend(eventId),
    state: () => store.state(),
  };
  return { flaky, control };
}

const exec = (path: string, sql: string) => {
  const db = new Database(path);
  db.run(sql);
  db.close();
};

describe('FeedSender: сбой базы', () => {
  const broken = async () => {
    await write(base('a.db'), changed(1));
    await write(base('b.db'), changed(2));
    exec(dir().file('a.db'), "UPDATE dmg_event SET envelope = 'x'");
  };
  const reason = `SqliteStore: событие shop.rec.changed ${testUuid(1)}: конверт не прочесть`;
  const down = [
    'error',
    'feed-sender',
    `Исходящие shop не читаются или не отмечаются: ${reason}`,
    { app: APP, modules: 'shop', reason },
  ] as const;
  const back = [
    'info',
    'feed-sender',
    'Исходящие shop снова в порядке',
    { app: APP, modules: 'shop', ms: 0 },
  ] as const;

  test('одна не читается — вторая и отметки идут, запись одна', async () => {
    const { feed, batches, parts } = bus();
    await broken();
    const sender = senderOf(feed, [base('a.db'), base('b.db')], {
      times: { ...TIMES, markMs: 10 },
    });

    await running(sender, async () => {
      await until(() => batches.length >= 4);
      expect(parts()).toEqual([ids(2)]);
      expect(statuses(dir().file('b.db'))[0]?.status).toBe('sent');
      expect(logged(sender.logger)).toEqual([down]);

      exec(dir().file('a.db'), 'DELETE FROM dmg_event');
      await until(() => sender.logger.records.length === 2);
    });

    expect(logged(sender.logger)).toEqual([down, back]);
  });

  test('flush() — сбой чтения наружу без записи, вторая отдана', async () => {
    const { feed, parts } = bus();
    await broken();
    const sender = senderOf(feed, [base('a.db'), base('b.db')]);

    await expect(sender.flush()).rejects.toThrow(reason);

    expect(parts()).toEqual([ids(2)]);
    expect(statuses(dir().file('b.db'))[0]?.status).toBe('sent');
    expect(sender.logger.records).toEqual([]);
  });

  test('mark бросает — вторая отмечена, пауза, повтор шина отсеяла, пара записей одна', async () => {
    const { feed, control, memory, batches } = bus();
    const at: number[] = [];
    control.answer = async () => {
      at.push(performance.now());
      return undefined;
    };
    await write(base('a.db'), changed(1));
    await write(base('b.db'), changed(2));
    const a = locked(base('a.db'));
    a.control.mark = true;
    const sender = senderOf(feed, [a.flaky, base('b.db')], {
      times: { ...TIMES, downMs: 40 },
    });

    await running(sender, async () => {
      await until(() => batches.length >= 3);
      expect(statuses(dir().file('a.db'))[0]?.status).toBe('new');
      expect(statuses(dir().file('b.db'))[0]?.status).toBe('sent');
      expect(sender.logger.records.length).toBe(1);

      a.control.mark = false;
      await until(() => sender.logger.records.length === 2);
      expect(statuses(dir().file('a.db'))[0]?.status).toBe('sent');
      // Повторы шина отсеяла.
      expect(await readAll(memory)).toEqual(ids(1, 2));
    });

    const [first = 0, second = 0] = at;
    expect(second - first).toBeGreaterThanOrEqual(39);
    expect(sender.logger.records.map((r) => r.level)).toEqual([
      'error',
      'info',
    ]);
  });

  test('mark бросает в flush() — наружу без записи, вторая отмечена', async () => {
    const { feed } = bus();
    await write(base('a.db'), changed(1));
    await write(base('b.db'), changed(2));
    const a = locked(base('a.db'));
    a.control.mark = true;
    const sender = senderOf(feed, [a.flaky, base('b.db')]);

    await expect(sender.flush()).rejects.toThrow('database is locked');

    expect(statuses(dir().file('b.db'))[0]?.status).toBe('sent');
    expect(sender.logger.records).toEqual([]);
  });

  test('в записи — все модули базы и текст не-Error', async () => {
    const { feed } = bus();
    const store = base('a.db');
    await write(store, changed(1));
    const sender = senderOf(feed, [
      {
        ...locked(store).flaky,
        modules: [ShopModuleDef, ShopModuleDef],
        mark: () => Promise.reject({ toString: () => 'диск' }),
      },
    ]);

    await running(sender, () => until(() => sender.logger.records.length > 0));

    expect(sender.logger.records[0]?.meta).toEqual({
      app: APP,
      modules: 'shop, shop',
      reason: 'диск',
    });
  });

  test('отметка прошла — база вернулась, хотя очередь не пуста', async () => {
    const { feed, control } = bus();
    const a = locked(base('a.db'));
    a.control.mark = true;
    const sender = senderOf(feed, [a.flaky]);
    /** Записей в логе к моменту каждой отправки. */
    const said: number[] = [];
    control.answer = async () => {
      said.push(sender.logger.records.length);
      if (said.length === 2) a.control.mark = false;
      return undefined;
    };
    await write(
      base('a.db'),
      ...Array.from({ length: 250 }, (_, i) => changed(i + 1)),
    );

    await running(sender, () => until(() => said.length === 4));

    // Первая и повтор, затем ещё две партии: вторая запись — до них.
    expect(said.slice(0, 4)).toEqual([0, 1, 2, 2]);
  }, 60_000);

  test('не отмеченное до отправки не мешает партии', async () => {
    const { feed, parts } = bus();
    await write(
      base('a.db', { outgoing: byText }),
      changed(1, 'мимо'),
      changed(2),
    );
    const a = locked(base('a.db', { outgoing: byText }));
    a.control.mark = true;

    await expect(senderOf(feed, [a.flaky]).flush()).rejects.toThrow(
      'database is locked',
    );

    expect(parts()).toEqual([ids(2)]);
  });
});

describe('FeedSender: сбойная база не держит остальных', () => {
  const LONG = { pollMs: 5, markMs: 60_000, downMs: 60_000 };
  const many = (count: number, from: number, at = AT) =>
    Array.from({ length: count }, (_, i) => changed(from + i, 'задача', at));

  test('не отмечается база с ранней сотней — соседняя уходит вся и сразу', async () => {
    const { feed, parts } = bus();
    const theirs = ids(...Array.from({ length: 200 }, (_, i) => 1001 + i));
    await write(base('a.db'), ...many(120, 1, AT - 1000));
    await write(base('b.db'), ...many(200, 1001));
    const a = locked(base('a.db'));
    a.control.mark = true;
    const b = base('b.db');
    const sender = senderOf(feed, [a.flaky, b], { times: LONG });

    await running(sender, () =>
      until(() => new Set(parts().flat()).isSupersetOf(new Set(theirs))),
    );

    expect(await b.pending(1)).toEqual([]);
    expect((await a.flaky.pending(200)).length).toBe(120);
    expect(sender.logger.records.length).toBe(1);
  }, 60_000);

  test('не читается база — соседняя уходит без пауз, а к ней идут раз в downMs', async () => {
    const { feed, parts } = bus();
    await write(base('b.db'), ...many(250, 1001));
    let asked = 0;
    const deaf: Outgoing = {
      ...locked(base('a.db')).flaky,
      pending: async () => {
        asked++;
        throw new Error('disk I/O error');
      },
    };
    const sender = senderOf(feed, [deaf, base('b.db')], { times: LONG });

    await running(sender, () => until(() => parts().length === 3));

    expect(asked).toBe(1);
  }, 60_000);

  test('flush() не ждёт паузы базы', async () => {
    const { feed } = bus();
    await write(base('a.db'), changed(1));
    const a = locked(base('a.db'));
    a.control.mark = true;
    const sender = senderOf(feed, [a.flaky], { times: LONG });
    await expect(sender.flush()).rejects.toThrow('database is locked');
    a.control.mark = false;

    await sender.flush();

    expect(states()).toEqual(['sent']);
  });

  test('в очереди только own, отметка бросает — запись одна, к базе идут раз в downMs', async () => {
    const { feed, batches } = bus();
    const store = base('a.db', { outgoing: byText });
    await write(store, changed(1, 'мимо'));
    let marks = 0;
    const deaf: Outgoing = {
      ...locked(store).flaky,
      mark: async () => {
        marks++;
        throw new Error('readonly database');
      },
    };
    const sender = senderOf(feed, [deaf], {
      times: { ...LONG, markMs: 10 },
    });

    await running(sender, () => until(() => batches.length >= 4));

    expect(marks).toBe(1);
    expect(sender.logger.records.length).toBe(1);
  });
});

describe('FeedSender: неожиданное в шаге', () => {
  /** База, чьи ждущие подменены. */
  const giving = (pending: () => readonly EventEnvelope[]): Outgoing => ({
    ...locked(base('a.db')).flaky,
    pending: async () => pending(),
  });

  test('цикл жив: запись, пауза, дальше — работа; stop() прощается', async () => {
    const { feed, batches } = bus();
    let bad = true;
    const at: number[] = [];
    const store = giving(() => {
      at.push(performance.now());
      return bad ? [null as unknown as EventEnvelope] : [];
    });
    const sender = senderOf(feed, [store], {
      times: { ...TIMES, downMs: 40 },
    });

    await running(sender, async () => {
      await until(
        () => at.length >= 3,
        () => 'три обращения',
      );
      bad = false;
      await until(
        () => batches.length > 0,
        () => 'партия после сбоев',
      );
    });

    const [first = 0, second = 0] = at;
    expect(second - first).toBeGreaterThanOrEqual(39);
    expect(logged(sender.logger)).toEqual([
      [
        'error',
        'feed-sender',
        'Сбой отправителя: TypeError',
        { app: APP, error: 'TypeError' },
      ],
      [
        'info',
        'feed-sender',
        'Отправитель снова работает',
        { app: APP, ms: 0 },
      ],
    ]);
    expect(batches.at(-1)?.bye).toBe(true);
  });

  test('логгер бросает — цикл жив, stop() не бросает и прощается', async () => {
    const { feed, control, batches } = bus();
    control.answer = async ({ bye }) => {
      if (bye) throw new FeedError('setup', 'не та шина');
      return undefined;
    };
    const logger = new MemoryLogger();
    logger.error = () => {
      throw new Error('EPIPE');
    };
    await write(
      base('a.db', { outgoing: byText }),
      changed(1, 'бросить'),
      changed(2),
    );
    const sender = senderOf(feed, [base('a.db', { outgoing: byText })], {
      logger,
    });

    await running(sender, () => until(() => states()[1] === 'sent'));

    expect(states()).toEqual(['refused', 'sent']);
    expect(batches.at(-1)?.bye).toBe(true);
  });

  test('событие без времени — refused, а не вечный шаг', async () => {
    const { feed } = bus();
    const real = base('a.db');
    await write(real, changed(1), changed(2));
    const store: Outgoing = {
      ...locked(real).flaky,
      pending: async (limit) =>
        (await real.pending(limit)).map((e) =>
          e.eventId === testUuid(1)
            ? { ...e, occurredAt: undefined as unknown as number }
            : e,
        ),
    };

    await senderOf(feed, [store]).flush();

    expect(states()).toEqual(['refused', 'sent']);
  });
});

describe('FeedSender: resend', () => {
  test('resend(id) и resend() — уходят следующим шагом', async () => {
    const { feed, control, parts } = bus();
    control.answer = async (batch) => ({
      refused: batch.events.map((e) => ({
        eventId: e.envelope.eventId,
        reason: 'нет',
      })),
    });
    await writeThree();
    const store = base('a.db');
    const sender = senderOf(feed, [store]);
    await sender.flush();
    control.answer = undefined;

    await store.resend(testUuid(2));
    await sender.flush();
    await store.resend();
    await sender.flush();

    expect(parts().slice(1)).toEqual([ids(2), ids(1, 3)]);
    expect(states()).toEqual(['sent', 'sent', 'sent']);
  });
});

describe('FeedSender: встроенная шина и провод', () => {
  test('шина-файл, 1000 событий: таймер срабатывает между партиями', async () => {
    const file = new SqliteFeed({
      path: dir().file('feed.db'),
      clock: () => AT,
      logger: new MemoryLogger(),
    });
    let sends = 0;
    let starved = 0;
    let fired = true;
    const feed: Feed = {
      send(app, batch) {
        if (batch.events.length > 0) {
          if (!fired) starved++;
          fired = false;
          setTimeout(() => {
            fired = true;
          }, 0);
          sends++;
        }
        return file.send(app, batch);
      },
      from: (publisher) => file.from(publisher),
    };
    const real = base('a.db');
    await write(
      real,
      ...Array.from({ length: 1000 }, (_, i) => changed(i + 1)),
    );
    const all = Promise.withResolvers<void>();
    let marked = 0;
    const store: Outgoing = {
      ...locked(real).flaky,
      mark: async (marks) => {
        await real.mark(marks);
        marked += marks.length;
        if (marked >= 1000) all.resolve();
      },
    };

    await running(senderOf(feed, [store]), () => all.promise);

    expect(new Set(states())).toEqual(new Set(['sent']));
    expect(sends).toBe(10);
    expect(starved).toBe(0);
  }, 60_000);

  test('сервер выключен — события ждут; вернулся на том же порту — все по порядку', async () => {
    const logger = new MemoryLogger();
    const memory = new MemoryFeed({ clock: () => AT });
    const { handle } = new FeedEndpoint({ feed: memory, logger });
    const first = await listen(0, handle);
    const { port = 0 } = first;
    await first.stop(true);
    const events = Array.from({ length: 120 }, (_, i) => changed(i + 1));
    const sender = senderOf(
      new HttpFeed({ url: `http://127.0.0.1:${port}` }, 25_000),
      [base('a.db')],
    );
    let server: Awaited<ReturnType<typeof listen>> | undefined;
    try {
      await running(sender, async () => {
        await write(base('a.db'), ...events);
        await until(() => sender.logger.records.length === 1);
        expect(new Set(states())).toEqual(new Set(['new']));

        server = await listen(port, handle);
        await until(() => states().every((x) => x === 'sent'));
        expect(await readAll(memory)).toEqual(events.map((e) => e.eventId));
      });
    } finally {
      await server?.stop(true);
    }
  }, 60_000);
});

describe('FeedSender: паузы', () => {
  test('после отказа шины — downMs, а не сразу', async () => {
    const { feed, control } = bus();
    const at: number[] = [];
    control.answer = async () => {
      at.push(performance.now());
      throw new FeedError('unavailable', 'нет ответа');
    };
    await writeThree();
    const sender = senderOf(feed, [base('a.db')], {
      times: { ...TIMES, downMs: 40 },
    });

    await running(sender, () => until(() => at.length >= 2));

    const [first = 0, second = 0] = at;
    expect(second - first).toBeGreaterThanOrEqual(39);
  });

  test('пока что-то ждёт — следующий шаг без паузы', async () => {
    const { feed, batches } = bus();
    await write(
      base('a.db'),
      ...Array.from({ length: 250 }, (_, i) => changed(i + 1)),
    );
    const sender = senderOf(feed, [base('a.db')], {
      times: { pollMs: 60_000, markMs: 60_000, downMs: 60_000 },
    });

    await running(sender, () => until(() => batches.length === 3));
  }, 60_000);
});

test('живой отправитель отмечается раньше, чем шина сочтёт его молчащим', () => {
  const { pollMs, markMs, downMs } = SENDER_TIMES;
  // Одна отметка не удалась; клиент ждёт ответа 3 с, и так дважды.
  expect(markMs + pollMs + downMs + 2 * 3000).toBeLessThan(FEED_SILENT_MS);
});

describe('FeedSender: объявление', () => {
  const build = (
    stores: readonly Outgoing[],
    { app = APP, defs = [ShopModuleDef] } = {},
  ) =>
    new FeedSender({
      app,
      feed: silent,
      stores,
      api: { defs },
      logger: new MemoryLogger(),
      clock: () => AT,
    });

  test('негодные маршруты базы называют отправителя', () => {
    const store = locked(base('a.db')).flaky;
    const bad = { modules: [ContractModuleDef], routes: [] };

    expect(() => build([{ ...store, outgoing: bad }])).toThrow(
      'FeedSender: событие shop.rec.changed — exposed без маршрута',
    );
  });

  test('модули базы в тексте — через запятую', () => {
    const store = {
      ...locked(base('a.db')).flaky,
      modules: [ShopModuleDef, ShopModuleDef],
    };

    expect(() => build([store, store])).toThrow(
      'FeedSender: база исходящих shop, shop названа дважды',
    );
  });

  test('пустое имя приложения', () => {
    expect(() => build([base('a.db')], { app: '' })).toThrow(
      'FeedSender: пустое имя приложения',
    );
  });

  test('одна база дважды', () => {
    const store = base('a.db');

    expect(() => build([store, store])).toThrow(
      'FeedSender: база исходящих shop названа дважды',
    );
  });

  test('exposed событие своего модуля, а базы с outgoing для него нет', () => {
    const plain = base('a.db', { outgoing: undefined });
    const text =
      'FeedSender: событие shop.rec.changed — exposed, а базы с outgoing для него в stores нет';

    expect(() => build([])).toThrow(text);
    expect(() => build([plain])).toThrow(text);
    // Соседняя отдаёт, а у этой событие молча осталось бы своим.
    expect(() => build([base('b.db'), plain])).toThrow(text);
  });

  test('база с outgoing есть, маршрута в ней нет', () => {
    expect(() => build([base('a.db', { outgoing: nothing })])).toThrow(
      'FeedSender: событие shop.rec.changed — exposed, а маршрута к нему нет',
    );
  });

  test('событие external-модуля и не exposed не проверяются', () => {
    const contract = moduleOf(
      EventDef.define('depot.box', {
        moved: event(RecEvents.changed.payload),
      }),
      true,
    );
    const inner = moduleOf(
      EventDef.define('shop.rec', {
        noted: event(RecEvents.noted.payload, false),
      }),
    );

    expect(() =>
      build([], { defs: [contract.module, inner.module] }),
    ).not.toThrow();
  });

  test('api без defs и лишний ключ не проходят tsc', () => {
    const spec = {
      app: APP,
      feed: silent,
      stores: [],
      logger: new MemoryLogger(),
      clock: () => AT,
    };
    const wrong = () => {
      // @ts-expect-error api без defs
      new FeedSender({ ...spec, api: {} });
      // @ts-expect-error лишний ключ объявления
      new FeedSender({ ...spec, api: { defs: [] }, extra: 1 });
    };

    expect(wrong).toBeDefined();
  });
});
