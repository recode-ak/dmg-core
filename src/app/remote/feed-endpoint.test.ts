import { describe, expect, test } from 'bun:test';
import { MemoryLogger } from '#core/testing/memory-logger';
import { testUuid } from '#core/testing/test-uuid';
import type {
  Feed,
  FeedBatch,
  FeedCursor,
  FeedPage,
  FeedReceipt,
} from '../feed/feed.types';
import { FeedError } from '../feed/feed-error';
import { ABSENT } from '../feed/presence';
import { MAX_BODY_BYTES } from './command-wire';
import { FeedEndpoint } from './feed-endpoint';

const APP = 'школа';
const PUB = 'магазин';
const NAMED = { 'dmg-app': encodeURIComponent(APP) };
/** Значение из тела и из сбоя: в ответах и записях входа его быть не должно. */
const SECRET = 'Иванова';

const envelope = { eventId: testUuid(1), payload: { name: SECRET } };
const item = { from: APP, envelope, to: 'all' };
const BATCH = { run: 'r1', events: [item] };

const PAGE: FeedPage = {
  kind: 'page',
  events: [{ seq: 3, envelope }],
  next: { seq: 3, eventId: testUuid(3) },
  publisher: { run: 'r1', mark: 2 },
};
const RECEIPT: FeedReceipt = {
  refused: [{ eventId: testUuid(1), reason: 'не конверт события' }],
};

const trace = () =>
  encodeURIComponent(
    JSON.stringify({
      cause: { kind: 'request', requestId: 'r' },
      correlationId: 'r',
      channel: { name: APP },
    }),
  );

type Identify = (
  request: Request,
) => string | undefined | Promise<string | undefined>;

/** Вход над поддельной шиной; `sent` и `reads` — что до неё дошло. */
function endpoint(
  options: {
    identify?: Identify;
    send?: Feed['send'];
    read?: (after: FeedCursor | null | undefined) => Promise<FeedPage>;
  } = {},
) {
  const sent: [string, FeedBatch][] = [];
  const reads: [string, string, FeedCursor | null | undefined][] = [];
  const logger = new MemoryLogger();
  const feed: Feed = {
    send: async (app, batch) => {
      sent.push([app, batch]);
      return options.send?.(app, batch) ?? RECEIPT;
    },
    from: (publisher) => ({
      read: async (app, after) => {
        reads.push([publisher, app, after]);
        return options.read?.(after) ?? PAGE;
      },
    }),
  };
  const { identify } = options;
  const { handle } = new FeedEndpoint({
    feed,
    logger,
    ...(identify && { identify }),
  });
  return { handle, sent, reads, logs: logger.records };
}

const post = (
  body: object | string = BATCH,
  headers: Record<string, string> = NAMED,
) =>
  new Request('http://bus/events', {
    method: 'POST',
    headers,
    body:
      typeof body === 'string' || body instanceof ReadableStream
        ? body
        : JSON.stringify(body),
  });

const get = (
  query = `?from=${encodeURIComponent(PUB)}`,
  headers: Record<string, string> = NAMED,
) => new Request(`http://bus/events${query}`, { headers });

describe('FeedEndpoint: шина за входом', () => {
  test.each<[string, object]>([
    ['обычная', BATCH],
    ['пустая прощальная', { run: 'r1', events: [], bye: true }],
    ['адресная', { run: 'r1', events: [{ ...item, to: { app: 'склад' } }] }],
  ])('партия %s доходит как есть, квитанция — тоже', async (_name, batch) => {
    const { handle, sent, logs } = endpoint();

    const response = await handle(post(batch));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(RECEIPT);
    expect(sent).toStrictEqual([[APP, batch as FeedBatch]]);
    expect(logs).toEqual([]);
  });

  test.each<[string, FeedCursor | null | undefined]>([
    ['', undefined],
    ['&last=x', undefined],
    ['&after=0', null],
    [`&after=7&last=${testUuid(7)}`, { seq: 7, eventId: testUuid(7) }],
    ['&after=0&last=x', { seq: 0, eventId: 'x' }],
  ])('чтение с закладкой «%s»: издатель, имя и место', async (rest, after) => {
    const { handle, reads, logs } = endpoint();

    const response = await handle(
      get(`?from=${encodeURIComponent(PUB)}${rest}`),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(PAGE);
    expect(reads).toStrictEqual([[PUB, APP, after]]);
    expect(logs).toEqual([]);
  });
});

describe('FeedEndpoint: путь, метод и имя', () => {
  test.each(['/events/', '/events/x', '/x/events', '/feed', '/'])(
    'путь %s — 404 без записи',
    async (path) => {
      const { handle, sent, reads, logs } = endpoint();

      const response = await handle(
        new Request(`http://bus${path}`, { headers: NAMED }),
      );

      expect(response.status).toBe(404);
      expect(await response.text()).toBe('нет такого адреса');
      expect([sent, reads, logs]).toEqual([[], [], []]);
    },
  );

  test.each(['PUT', 'DELETE', 'HEAD', 'OPTIONS'])(
    'метод %s — 405 с allow',
    async (method) => {
      const { handle, sent, reads, logs } = endpoint();

      const response = await handle(
        new Request('http://bus/events', { method, headers: NAMED }),
      );

      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe('GET, POST');
      // У HEAD тела нет.
      if (method !== 'HEAD') {
        expect(await response.text()).toBe('только GET и POST');
      }
      expect([sent, reads, logs]).toEqual([[], [], []]);
    },
  );

  const unnamed: [string, Record<string, string>, Identify | undefined][] = [
    ['нет заголовка', {}, undefined],
    ['след с каналом имени не даёт', { 'dmg-trace': trace() }, undefined],
    ['пустой dmg-app', { 'dmg-app': '' }, undefined],
    ['не раскодировался', { 'dmg-app': '%E0%A4%A' }, undefined],
    ['identify — undefined', NAMED, () => undefined],
    ['identify — пустая строка', NAMED, async () => ''],
  ];

  test.each(unnamed)(
    'имя не названо (%s) — 401 и warn',
    async (_name, headers, identify) => {
      const { handle, sent, reads, logs } = endpoint(identify && { identify });

      const responses = [
        await handle(post(BATCH, headers)),
        await handle(get(undefined, headers)),
      ];

      for (const response of responses) {
        expect(response.status).toBe(401);
        expect(await response.text()).toBe('приложение не названо');
      }
      expect([sent, reads]).toEqual([[], []]);
      expect(logs.map((l) => [l.level, l.source])).toEqual([
        ['warn', 'feed'],
        ['warn', 'feed'],
      ]);
    },
  );

  test('своё имя от identify идёт в шину', async () => {
    const { handle, sent, reads } = endpoint({
      identify: async (request) => `по-${request.headers.get('x-key')}`,
    });
    const key = { 'x-key': 'k' };

    await handle(post(BATCH, key));
    await handle(get(undefined, key));

    expect(sent.map(([app]) => app)).toEqual(['по-k']);
    expect(reads.map(([, app]) => app)).toEqual(['по-k']);
  });

  test.each<[string, Identify]>([
    [
      'бросает',
      () => {
        throw new Error(SECRET);
      },
    ],
    ['отклоняет', () => Promise.reject(new Error(SECRET))],
  ])('identify %s — 500 без текста сбоя и error', async (_name, identify) => {
    const { handle, sent, reads, logs } = endpoint({ identify });

    const responses = [await handle(post()), await handle(get())];

    for (const response of responses) {
      expect(response.status).toBe(500);
      expect(await response.text()).not.toContain(SECRET);
    }
    expect([sent, reads]).toEqual([[], []]);
    const record = ['error', 'feed', 'identify бросила — запрос не исполнен'];
    expect(logs.map((l) => [l.level, l.source, l.message])).toEqual([
      record,
      record,
    ]);
    expect(JSON.stringify(logs)).toContain(SECRET);
  });

  test('identify — раз на запрос и только на свой путь и метод', async () => {
    let asked = 0;
    const { handle } = endpoint({
      identify: () => {
        asked += 1;
        return APP;
      },
    });

    await handle(new Request('http://bus/nope'));
    await handle(new Request('http://bus/events', { method: 'PUT' }));
    expect(asked).toBe(0);
    await handle(get());
    await handle(post());
    expect(asked).toBe(2);
  });

  test('имя проверяется раньше тела: негодное тело без имени — 401', async () => {
    const { handle } = endpoint();

    expect((await handle(post('{', {}))).status).toBe(401);
  });

  test('identify прочитала тело — 400 и warn, с clone() партия проходит', async () => {
    const read = endpoint({
      identify: async (request) => {
        await request.text();
        return APP;
      },
    });
    const cloned = endpoint({
      identify: async (request) => {
        await request.clone().text();
        return APP;
      },
    });

    const refused = await read.handle(post());
    const passed = await cloned.handle(post());

    expect(refused.status).toBe(400);
    expect(await refused.text()).toBe('тело не прочиталось');
    expect(read.sent).toEqual([]);
    expect(read.logs).toMatchObject([
      { level: 'warn', source: 'feed', meta: { app: APP } },
    ]);
    expect(passed.status).toBe(200);
  });
});

/** Партия, чей JSON занимает ровно `bytes` байт. */
function sized(bytes: number): string {
  const bare = (pad: string) =>
    JSON.stringify({ run: 'r1', events: [{ ...item, envelope: { pad } }] });
  const rest = bytes - new TextEncoder().encode(bare('')).byteLength;
  return bare('x'.repeat(rest));
}

describe('FeedEndpoint: тело и параметры', () => {
  test('тело ровно в предел — 200, на байт больше — 413 и warn', async () => {
    const { handle, sent, logs } = endpoint();

    expect((await handle(post(sized(MAX_BODY_BYTES)))).status).toBe(200);
    const response = await handle(post(sized(MAX_BODY_BYTES + 1)));

    expect(response.status).toBe(413);
    expect(await response.text()).toBe('тело больше предела');
    expect(sent).toHaveLength(1);
    expect(logs).toStrictEqual([
      {
        level: 'warn',
        source: 'feed',
        message: 'Запрос отклонён: тело больше предела',
        meta: { app: APP },
      },
    ]);
  });

  const broken = () =>
    new ReadableStream({
      start: (controller) => controller.error(new Error('обрыв')),
    });

  test.each<[string, () => string | ReadableStream, string]>([
    ['не JSON', () => `{ ${SECRET}`, 'не JSON'],
    ['пусто', () => '', 'не JSON'],
    ['обрыв', broken, 'тело не прочиталось'],
    ...(
      [
        ['не объект', 7],
        ['null', null],
        ['нет run', { events: [] }],
        ['run не строка', { run: 7, events: [] }],
        ['нет events', { run: 'r1' }],
        ['events не массив', { run: 'r1', events: { 0: item } }],
        ['событие не объект', { run: 'r1', events: [SECRET] }],
        ['нет from', { run: 'r1', events: [{ envelope, to: 'all' }] }],
        ['from не строка', { run: 'r1', events: [{ ...item, from: 7 }] }],
        ['нет envelope', { run: 'r1', events: [{ from: APP, to: 'all' }] }],
        ['bye false', { ...BATCH, bye: false }],
        ['bye строкой', { ...BATCH, bye: SECRET }],
      ] as const
    ).map(
      ([name, body]) =>
        [name, () => JSON.stringify(body), 'не партия'] as [
          string,
          () => string | ReadableStream,
          string,
        ],
    ),
  ])('тело: %s — 400 и warn, шина не позвана', async (_name, body, reason) => {
    const { handle, sent, logs } = endpoint();

    const response = await handle(post(body()));

    expect(response.status).toBe(400);
    expect(await response.text()).toBe(reason);
    expect(sent).toEqual([]);
    expect(logs).toMatchObject([
      {
        level: 'warn',
        source: 'feed',
        message: `Запрос отклонён: ${reason}`,
        meta: { app: APP },
      },
    ]);
    expect(JSON.stringify(logs)).not.toContain(SECRET);
  });

  test('событие без to — не отказ: решает шина', async () => {
    const { handle, sent } = endpoint();
    const bare = { run: 'r1', events: [{ from: APP, envelope }] };

    expect((await handle(post(bare))).status).toBe(200);
    expect(sent).toStrictEqual([[APP, bare as never]]);
  });

  test.each([
    ['', 'издатель не назван'],
    ['?from=', 'издатель не назван'],
    ['?from=p&after=', 'неверная закладка'],
    ['?from=p&after=-1&last=x', 'неверная закладка'],
    ['?from=p&after=1.5&last=x', 'неверная закладка'],
    ['?from=p&after=1e3&last=x', 'неверная закладка'],
    ['?from=p&after=0x1&last=x', 'неверная закладка'],
    ['?from=p&after=+1&last=x', 'неверная закладка'],
    ['?from=p&after=9007199254740993&last=x', 'неверная закладка'],
    ['?from=p&after=abc', 'неверная закладка'],
    ['?from=p&after=7', 'неверная закладка'],
    ['?from=p&after=7&last=', 'неверная закладка'],
  ])('чтение «%s» — 400 и warn', async (query, reason) => {
    const { handle, reads, logs } = endpoint();

    const response = await handle(get(query));

    expect(response.status).toBe(400);
    expect(await response.text()).toBe(reason);
    expect(reads).toEqual([]);
    expect(logs).toMatchObject([
      { level: 'warn', source: 'feed', meta: { app: APP } },
    ]);
  });
});

describe('FeedEndpoint: отказы шины', () => {
  /** Шина, которая на всё отвечает этим отказом: статусы, тела, записи. */
  async function failing(error: unknown) {
    const reject = () => Promise.reject(error);
    const { handle, logs } = endpoint({ send: reject, read: reject });
    const answers: [number, string][] = [];
    for (const request of [post(), get()]) {
      const response = await handle(request);
      answers.push([response.status, await response.text()]);
    }
    return { answers, logs };
  }

  test.each<[FeedError['kind'], number]>([
    ['setup', 400],
    ['tooLarge', 413],
  ])('%s — %d и warn с причиной', async (kind, status) => {
    const { answers, logs } = await failing(new FeedError(kind, 'причина'));

    expect(answers).toEqual([
      [status, 'причина'],
      [status, 'причина'],
    ]);
    const record = {
      level: 'warn' as const,
      source: 'feed',
      message: 'Запрос отклонён: причина',
      meta: { app: APP },
    };
    expect(logs).toStrictEqual([record, record]);
  });

  test.each([
    [ABSENT.unknown, '{"absent":"unknown"}'],
    [ABSENT.stopped, '{"absent":"stopped"}'],
    [ABSENT.silent, '{"absent":"silent"}'],
  ])('издателя нет («%s») — 503 %s без записей', async (words, body) => {
    const { answers, logs } = await failing(
      new FeedError('unavailable', words),
    );

    expect(answers).toEqual([
      [503, body],
      [503, body],
    ]);
    expect(logs).toEqual([]);
  });

  test('unavailable с другой причиной — 503 {}, и причина в логе', async () => {
    const { answers, logs } = await failing(
      new FeedError('unavailable', 'нет ответа (ECONNREFUSED)'),
    );

    expect(answers).toEqual([
      [503, '{}'],
      [503, '{}'],
    ]);
    const record = {
      level: 'warn' as const,
      source: 'feed',
      message: 'Шина не отвечает: нет ответа (ECONNREFUSED)',
      meta: { app: APP },
    };
    expect(logs).toStrictEqual([record, record]);
  });

  test('иное исключение — 500 без текста сбоя и error', async () => {
    const { answers, logs } = await failing(new Error('диск полон'));

    expect(answers).toEqual([
      [500, 'сбой шины'],
      [500, 'сбой шины'],
    ]);
    const record = {
      level: 'error' as const,
      source: 'feed',
      message: 'Шина не ответила',
      meta: { app: APP },
    };
    expect(logs).toMatchObject([record, record]);
    expect(JSON.stringify(logs)).toContain('диск полон');
    expect(JSON.stringify(logs)).not.toContain(SECRET);
  });
});

describe('FeedEndpoint: типы', () => {
  test('лишний ключ и feed без send — не по типу', () => {
    const logger = new MemoryLogger();
    const feed: Feed = {
      send: async () => ({ refused: [] }),
      from: () => ({ read: async () => PAGE }),
    };
    const wrong = () => [
      // @ts-expect-error опечатка в ключе
      new FeedEndpoint({ feed, logger, identity: () => APP }),
      // @ts-expect-error шина без send
      new FeedEndpoint({ feed: { from: feed.from }, logger }),
    ];
    expect(wrong).toBeFunction();
  });
});
