import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import { feedContract } from '#core/testing/feed-contract';
import { MemoryLogger } from '#core/testing/memory-logger';
import { useTempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import type { EventEnvelope } from '../events/event-envelope';
import { MAX_BODY_BYTES } from '../remote/command-wire';
import { FeedEndpoint } from '../remote/feed-endpoint';
import { SqliteFeed } from '../sqlite/sqlite-feed';
import type { Audience, FeedBatch } from './feed.types';
import { FeedError } from './feed-error';
import { HttpFeed } from './http-feed';
import { MemoryFeed } from './memory-feed';
import { ABSENT } from './presence';

/** Отказ вызова видом и причиной; прошёл — `'отвечает'`. */
async function refusal(call: Promise<unknown>): Promise<string> {
  try {
    await call;
    return 'отвечает';
  } catch (error) {
    if (!(error instanceof FeedError)) throw error;
    expect(`${error.message} ${error.reason}`).not.toContain(SECRET);
    return `${error.kind}: ${error.reason}`;
  }
}

/** Под нагрузкой ответ шины бывает длиннее срока в 3 с. */
const PATIENT_MS = 25_000;

const servers: { stop(force?: boolean): unknown }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

function listen(handle: (request: Request) => Response | Promise<Response>) {
  return Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: handle });
}

// Над памятью: набор гоняет провод, а не диск — под нагрузкой одна запись файла
// шины бывает дольше срока. Свой такой же набор у `SqliteFeed` есть.
feedContract({
  name: 'MemoryFeed через HttpFeed и FeedEndpoint',
  open: ({ clock, logger }) => {
    // Логгер один: лишняя запись входа — красный.
    const feed = new MemoryFeed({ clock, logger });
    const server = listen(new FeedEndpoint({ feed, logger }).handle);
    const url = `http://127.0.0.1:${server.port}`;
    return {
      feed: new HttpFeed({ url }, PATIENT_MS),
      close: () => server.stop(true),
    };
  },
}).describe();

const APP = 'школа';
const PUB = 'магазин';
/** Метка чужого ответа и значения события: в причине отказа их нет. */
const SECRET = 'Иванова';

function serve(handle: (request: Request) => Response | Promise<Response>) {
  const server = listen(handle);
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

const envelope = (n: number, payload: object = {}): EventEnvelope => ({
  name: 'todo.task.created',
  payload,
  eventId: testUuid(n),
  occurredAt: 1,
  aggregateId: testUuid(1),
  cause: { kind: 'request', requestId: `r-${n}` },
  correlationId: `c-${n}`,
});

const item = (e: EventEnvelope, to: Audience = 'all') => ({
  from: APP,
  envelope: e,
  to,
});

const batch = (...events: FeedBatch['events']): FeedBatch => ({
  run: 'r1',
  events,
});

/** Клиент и что ушло по сети; отвечает `answer`. */
function recording(answer: (request: Request) => Response) {
  const seen: { method: string; path: string; app: string; body: string }[] =
    [];
  const url = serve(async (request) => {
    const { pathname, search } = new URL(request.url);
    seen.push({
      method: request.method,
      path: `${pathname}${search}`,
      app: request.headers.get('dmg-app') ?? '',
      body: await request.text(),
    });
    return answer(request);
  });
  return { seen, url };
}

const accepted = () => Response.json({ refused: [] });
const page = () =>
  Response.json({
    kind: 'page',
    events: [],
    next: null,
    publisher: { run: 'r1', mark: 1 },
  });

describe('HttpFeed: запрос', () => {
  test('чтение: путь, издатель, закладка и имя; хвостовой / лишний', async () => {
    const { seen, url } = recording(page);
    const feed = new HttpFeed({ url: `${url}//` });
    const source = feed.from('a&b c');

    await source.read(APP);
    await source.read(APP, null);

    expect(seen.map((r) => [r.method, r.path, r.app, r.body])).toEqual([
      ['GET', '/events?from=a%26b+c', encodeURIComponent(APP), ''],
      ['GET', '/events?from=a%26b+c&after=0', encodeURIComponent(APP), ''],
    ]);
  });

  test('закладка с eventId кодируется', async () => {
    const after = { seq: 7, eventId: 'a&b c' };
    const { seen, url } = recording(() =>
      Response.json({
        kind: 'lost',
        head: null,
        publisher: { run: 'r1', mark: 1 },
      }),
    );

    await new HttpFeed({ url }).from(PUB).read(APP, after);

    expect(seen[0]?.path).toBe(
      `/events?from=${encodeURIComponent(PUB)}&after=7&last=a%26b+c`,
    );
  });

  test('партия: POST, имя, тело; bye только когда true', async () => {
    const { seen, url } = recording(accepted);
    const feed = new HttpFeed({ url });
    const events = [item(envelope(1)), item(envelope(2), { app: 'склад' })];

    await feed.send(APP, batch(...events));
    await feed.send(APP, { ...batch(), bye: true });

    expect(seen.map((r) => [r.method, r.path, r.app])).toEqual([
      ['POST', '/events', encodeURIComponent(APP)],
      ['POST', '/events', encodeURIComponent(APP)],
    ]);
    expect(seen.map((r) => JSON.parse(r.body))).toStrictEqual([
      { run: 'r1', events },
      { run: 'r1', events: [], bye: true },
    ]);
  });

  test('конверт едет байт в байт и не собирается дважды', async () => {
    const { seen, url } = recording(accepted);
    let built = 0;
    const lazy = {
      toJSON: () => {
        built += 1;
        return { n: built };
      },
    };
    const sent = { ...envelope(1, lazy), extra: 'лишнее для схемы' };

    await new HttpFeed({ url }).send(APP, batch(item(sent)));

    expect(built).toBe(1);
    expect(seen[0]?.body).toContain(
      `"envelope":${JSON.stringify({ ...sent, payload: { n: 1 } })},`,
    );
  });
});

describe('HttpFeed: свои отказы', () => {
  test('неверная настройка партии и читателя — setup без сети', async () => {
    const { seen, url } = recording(accepted);
    const feed = new HttpFeed({ url });

    const calls = [
      feed.send('', batch()),
      feed.send(APP, { run: '', events: [] }),
      feed.send(APP, batch({ ...item(envelope(1)), from: PUB })),
      feed.from(APP).read(APP),
      feed.from(PUB).read(''),
    ];

    for (const call of calls) {
      expect(await refusal(call)).toStartWith('setup: ');
    }
    expect(await refusal(feed.from(APP).read(APP))).toBe(
      `setup: ${APP} читает сам себя`,
    );
    expect(seen).toEqual([]);
  });

  test('негодное событие — в refused без сети; отказано всё — ушла пустая', async () => {
    const { seen, url } = recording(accepted);

    const receipt = await new HttpFeed({ url }).send(
      APP,
      batch(item(envelope(1, { size: 1n }))),
    );

    expect(receipt.refused).toEqual([
      { eventId: testUuid(1), reason: 'не записать в JSON' },
    ]);
    expect(seen.map((r) => JSON.parse(r.body))).toEqual([
      { run: 'r1', events: [] },
    ]);
  });

  test('в квитанции свои отказы, затем отказы шины', async () => {
    const taken = { eventId: testUuid(2), reason: 'занят' };
    const { url } = recording(() => Response.json({ refused: [taken] }));

    const receipt = await new HttpFeed({ url }).send(
      APP,
      batch(item(envelope(2)), item(envelope(1, { size: 1n }))),
    );

    expect(receipt.refused).toEqual([
      { eventId: testUuid(1), reason: 'не записать в JSON' },
      taken,
    ]);
  });
});

/** Оба вызова клиента против одного и того же ответа. */
function calls(url: string) {
  const feed = new HttpFeed({ url });
  return [
    () => feed.send(APP, batch(item(envelope(1)))),
    () => feed.from(PUB).read(APP),
  ];
}

describe('HttpFeed: ответы шины', () => {
  const answering = (body: string | null, status: number) =>
    serve(() => new Response(body, { status }));

  async function refusals(url: string): Promise<string[]> {
    const found: string[] = [];
    for (const call of calls(url)) found.push(await refusal(call()));
    return found;
  }

  const twice = (reason: string) => [reason, reason];

  test.each([
    [400, 'setup: шина не приняла запрос (400)'],
    [401, 'setup: шина не приняла имя приложения (401)'],
    [404, 'setup: по адресу нет шины (404)'],
    [413, 'tooLarge: запрос больше предела шины (413)'],
    [201, 'unavailable: шина ответила 201'],
    [299, 'unavailable: шина ответила 299'],
    [300, 'unavailable: редирект'],
    [399, 'unavailable: редирект'],
    [402, 'setup: шина ответила 402'],
    [403, 'setup: шина ответила 403'],
    [405, 'setup: шина ответила 405'],
    [408, 'unavailable: шина ответила 408'],
    [429, 'unavailable: шина ответила 429'],
    [499, 'setup: шина ответила 499'],
    [500, 'unavailable: шина ответила 500'],
    [502, 'unavailable: шина ответила 502'],
  ])('статус %d — %s', async (status, reason) => {
    const url = answering(SECRET, status);

    expect(await refusals(url)).toEqual(twice(reason));
  });

  test.each<[string, string | null, string]>([
    ['unknown', '{"absent":"unknown"}', ABSENT.unknown],
    ['stopped', '{"absent":"stopped"}', ABSENT.stopped],
    ['silent', '{"absent":"silent"}', ABSENT.silent],
    ['незнакомый код', `{"absent":"${SECRET}"}`, 'шина ответила 503'],
    ['имя из прототипа', '{"absent":"toString"}', 'шина ответила 503'],
    ['без кода', '{}', 'шина ответила 503'],
    ['не JSON', SECRET, 'шина ответила 503'],
    ['без тела', null, 'шина ответила 503'],
  ])('503, %s', async (_name, body, reason) => {
    const url = answering(body, 503);

    expect(await refusals(url)).toEqual(twice(`unavailable: ${reason}`));
  });

  test('редирект не пройден, и годный ответ по нему не в счёт', async () => {
    let followed = 0;
    const url = serve((request) => {
      if (new URL(request.url).pathname === '/other') {
        followed += 1;
        return accepted();
      }
      return new Response(null, {
        status: 307,
        headers: { location: '/other' },
      });
    });

    expect(await refusals(url)).toEqual(twice('unavailable: редирект'));
    expect(followed).toBe(0);
  });

  test('нет связи', async () => {
    const server = listen(() => new Response(''));
    const url = `http://127.0.0.1:${server.port}`;
    await server.stop(true);

    expect(await refusals(url)).toEqual(
      twice('unavailable: нет ответа (ECONNREFUSED)'),
    );
  });

  test('обрыв посреди тела', async () => {
    const server = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: {
        data(socket) {
          socket.write('HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\n{"re');
          setTimeout(() => socket.end(), 50);
        },
      },
    });
    servers.push(server);

    expect(await refusals(`http://127.0.0.1:${server.port}`)).toEqual(
      twice('unavailable: нет ответа (ECONNRESET)'),
    );
  });

  test('срок покрывает и тело: замерший ответ очередь не держит', async () => {
    const url = serve(
      () =>
        new Response(
          new ReadableStream({
            start: (controller) => controller.enqueue(new Uint8Array([123])),
          }),
        ),
    );
    const feed = new HttpFeed({ url }, 200);

    const found = await Promise.race([
      Promise.all([
        refusal(feed.send(APP, batch())),
        refusal(feed.send(APP, batch())),
      ]),
      Bun.sleep(10_000).then(() => ['очередь стоит']),
    ]);

    expect(found).toEqual(twice('unavailable: нет ответа (TimeoutError)'));
  });

  test('соединение из пула не берётся', async () => {
    const ports: number[] = [];
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request, self) {
        ports.push(self.requestIP(request)?.port ?? 0);
        return accepted();
      },
    });
    servers.push(server);
    const feed = new HttpFeed({ url: `http://127.0.0.1:${server.port}` });

    await feed.send(APP, batch());
    await feed.send(APP, batch());

    expect(new Set(ports).size).toBe(2);
  });

  test('срок по умолчанию — 3 с', async () => {
    const url = serve(async () => {
      await Bun.sleep(3500);
      return accepted();
    });
    const started = performance.now();

    const found = await Promise.all(calls(url).map((c) => refusal(c())));

    expect(found).toEqual(twice('unavailable: нет ответа (TimeoutError)'));
    // Сверху срок держит сервер: опоздавший ответ годен.
    expect(performance.now() - started).toBeGreaterThanOrEqual(2900);
  }, 10_000);

  test.each<[string, string, string]>([
    ['не JSON', `{ ${SECRET}`, 'не JSON'],
    [
      'тело больше предела',
      `"${'x'.repeat(MAX_BODY_BYTES)}"`,
      'тело больше предела',
    ],
  ])('200, %s', async (_name, body, reason) => {
    const url = answering(body, 200);

    expect(await refusals(url)).toEqual(twice(`unavailable: ${reason}`));
  });

  const OFF = 'unavailable: ответ не по протоколу';

  test.each<[string, unknown]>([
    ['нет refused', {}],
    ['refused не массив', { refused: SECRET }],
    ['нет reason', { refused: [{ eventId: testUuid(1) }] }],
    ['чужой eventId', { refused: [{ eventId: SECRET, reason: 'x' }] }],
    [
      'eventId события, отказанного самим клиентом',
      { refused: [{ eventId: testUuid(2), reason: 'x' }] },
    ],
  ])('негодная квитанция: %s', async (_name, body) => {
    const url = serve(() => Response.json(body));
    const sent = new HttpFeed({ url }).send(
      APP,
      batch(item(envelope(1)), item(envelope(2, { size: 1n }))),
    );

    expect(await refusal(sent)).toBe(OFF);
  });

  test('слова отказа шины едут как есть, лишние поля срезаются', async () => {
    const refused = { eventId: testUuid(1), reason: 'слова шины' };
    const url = serve(() =>
      Response.json({ refused: [{ ...refused, note: 'x' }], note: 'x' }),
    );

    const receipt = await new HttpFeed({ url }).send(
      APP,
      batch(item(envelope(1))),
    );

    expect(receipt).toStrictEqual({ refused: [refused] });
  });

  const sign = { run: 'r1', mark: 1 };
  const head = { seq: 2, eventId: testUuid(2) };
  const good = { kind: 'page', events: [], next: head, publisher: sign };

  test.each<[string, object]>([
    ['нет publisher', { kind: 'page', events: [], next: head }],
    ['lost без publisher', { kind: 'lost', head }],
    ['mark 0', { ...good, publisher: { ...sign, mark: 0 } }],
    ['mark дробный', { ...good, publisher: { ...sign, mark: 1.5 } }],
    ['run пуст', { ...good, publisher: { ...sign, run: '' } }],
    [
      'события при первом подключении',
      { ...good, events: [{ seq: 1, envelope: {} }] },
    ],
    ['lost при первом подключении', { kind: 'lost', head, publisher: sign }],
  ])('негодная страница: %s', async (_name, body) => {
    const url = serve(() => Response.json(body));

    expect(await refusal(new HttpFeed({ url }).from(PUB).read(APP))).toBe(OFF);
  });

  test('страница: лишние поля срезаются, конверт — как есть', async () => {
    const event = { seq: 1, envelope: { eventId: 'e', extra: { deep: 1 } } };
    const url = serve(() =>
      Response.json({
        ...good,
        events: [{ ...event, note: 'x' }],
        publisher: { ...sign, note: 'x' },
        note: 'x',
      }),
    );

    const found = await new HttpFeed({ url }).from(PUB).read(APP, null);

    expect(found).toStrictEqual({
      kind: 'page',
      events: [event],
      next: head,
      publisher: sign,
    });
  });
});

/** Страница и отказ по протоколу издателя `PUB` глазами `APP`. */
describe('HttpFeed: страницы', () => {
  const cursor = (seq: number) => ({ seq, eventId: testUuid(seq) });
  const event = (seq: number) => ({
    seq,
    envelope: { eventId: testUuid(seq) },
  });
  const page = (seqs: number[], next: number | null) => ({
    kind: 'page' as const,
    events: seqs.map(event),
    next: next === null ? null : cursor(next),
  });
  const sign = { run: 'r1', mark: 1 };
  const OFF = 'unavailable: ответ не по протоколу';

  /** Шина, отвечающая этой страницей; массив уходит как есть. */
  const answering = (body: object) => {
    const sent = Array.isArray(body) ? body : { ...body, publisher: sign };
    const url = serve(() => Response.json(sent));
    return new HttpFeed({ url }).from(PUB);
  };

  test.each<[string, object, ReturnType<typeof cursor> | null | undefined]>([
    ['не объект', [SECRET], undefined],
    ['чужой kind', { kind: SECRET }, undefined],
    ['нет events', { kind: 'page', next: null }, undefined],
    ['нет конверта', { ...page([], 1), events: [{ seq: 1 }] }, undefined],
    ['нет next', { kind: 'page', events: [] }, undefined],
    ['lost без head', { kind: 'lost' }, cursor(1)],
    [
      'номер не целый',
      { ...page([], 2), events: [{ seq: 1.5, envelope: {} }] },
      null,
    ],
    ['номер нулевой', page([0], 1), null],
    [
      'next не целый',
      { ...page([], null), next: { seq: 1.5, eventId: 'e' } },
      undefined,
    ],
    [
      'next без eventId',
      { ...page([], null), next: { seq: 1, eventId: '' } },
      undefined,
    ],
    ['события при первом подключении', page([1], 1), undefined],
    ['lost при первом подключении', { kind: 'lost', head: null }, undefined],
    [
      'lost для «было пусто», а журнал пуст',
      { kind: 'lost', head: null },
      null,
    ],
    [
      'lost, а конец — та же закладка',
      { kind: 'lost', head: cursor(5) },
      cursor(5),
    ],
    [
      'тот же номер, другой eventId',
      { ...page([], 5), next: { seq: 5, eventId: testUuid(9) } },
      cursor(5),
    ],
    ['номера не растут', page([2, 2], 3), null],
    ['номера убывают', page([3, 2], 3), null],
    ['номер не больше after', page([5], 6), cursor(5)],
    ['события без next', page([1], null), null],
    ['next меньше последнего', page([1, 2], 1), null],
    ['пустая страница, next назад', page([], 4), cursor(5)],
    ['пустая страница без next при after', page([], null), cursor(5)],
  ])('негодный ответ: %s', async (_name, body, after) => {
    const source = answering(body);

    expect(await refusal(source.read(APP, after))).toBe(OFF);
  });

  test.each<[string, object, ReturnType<typeof cursor> | null | undefined]>([
    ['первое подключение', page([], 9), undefined],
    ['пустой журнал', page([], null), null],
    ['новое после закладки', page([6, 9], 9), cursor(5)],
    ['чужие события: next ушёл вперёд', page([], 8), cursor(5)],
    ['ничего нового', page([], 5), cursor(5)],
    ['lost', { kind: 'lost', head: cursor(2) }, cursor(5)],
    ['lost для «было пусто»', { kind: 'lost', head: cursor(2) }, null],
    [
      'lost: под тем же номером другое событие',
      { kind: 'lost', head: { seq: 5, eventId: testUuid(9) } },
      cursor(5),
    ],
    ['lost пустого журнала', { kind: 'lost', head: null }, cursor(5)],
  ])('законный ответ: %s', async (_name, body, after) => {
    const source = answering(body);
    const expected = { ...body, publisher: sign };

    expect(await source.read(APP, after)).toStrictEqual(expected as never);
  });
});

/** Шина, чей первый ответ ждёт `release`; `arrived` — тела пришедших. */
function held(first: () => Response = accepted) {
  const arrived: string[] = [];
  const gate = Promise.withResolvers<void>();
  const url = serve(async (request) => {
    if (request.method === 'GET') return page();
    const { run } = (await request.json()) as FeedBatch;
    arrived.push(run);
    if (arrived.length > 1) return accepted();
    await gate.promise;
    return first();
  });
  const feed = new HttpFeed({ url }, PATIENT_MS);
  const send = (run: string) => feed.send(APP, { run, events: [] });
  return { feed, send, arrived, release: () => gate.resolve() };
}

/** Даёт ушедшим запросам дойти до сервера. */
const settle = () => Bun.sleep(100);

describe('HttpFeed: порядок партий', () => {
  test('вторая не уходит, пока не отвечено на первую', async () => {
    const { send, arrived, release } = held();

    const both = [send('1'), send('2')];
    await settle();
    expect(arrived).toEqual(['1']);
    release();
    await Promise.all(both);

    expect(arrived).toEqual(['1', '2']);
  });

  test('отказ первой следующую не держит', async () => {
    const { send, arrived, release } = held(
      () => new Response('', { status: 500 }),
    );

    const first = refusal(send('1'));
    const second = send('2');
    release();

    expect(await first).toBe('unavailable: шина ответила 500');
    expect(await second).toEqual({ refused: [] });
    expect(arrived).toEqual(['1', '2']);
  });

  test('ожидание в очереди в срок не входит', async () => {
    const url = serve(async () => {
      await Bun.sleep(700);
      return accepted();
    });
    const feed = new HttpFeed({ url }, 2000);

    const all = ['1', '2', '3', '4'].map((run) =>
      feed.send(APP, { run, events: [] }),
    );

    expect(await Promise.all(all)).toHaveLength(4);
  });

  test('чтение партии не ждёт', async () => {
    const { feed, send, release } = held();

    const sent = send('1');
    expect((await feed.from(PUB).read(APP)).kind).toBe('page');
    release();
    await sent;
  });
});

describe('HttpFeed: большая партия через настоящий вход', () => {
  const events = (count: number) =>
    batch(
      ...Array.from({ length: count }, (_, i) =>
        item(envelope(i + 1, { text: 'x'.repeat(240 * 1024) })),
      ),
    );

  test('5 МиБ — tooLarge, 1,2 МиБ — принята', async () => {
    const logger = new MemoryLogger();
    const feed = new MemoryFeed({ clock: () => 1, logger });
    const url = serve(new FeedEndpoint({ feed, logger }).handle);
    const http = new HttpFeed({ url }, PATIENT_MS);

    expect(await refusal(http.send(APP, events(22)))).toBe(
      'tooLarge: запрос больше предела шины (413)',
    );
    expect(await http.send(APP, events(5))).toEqual({ refused: [] });
    expect((await http.from(APP).read(PUB, null)).kind).toBe('page');
  });
});

describe('HttpFeed: шина в файле', () => {
  const dir = useTempDir('http-feed-');

  test('файл занят — unavailable, повтор той же партии принят один раз', async () => {
    const path = dir().file('feed.db');
    const logger = new MemoryLogger();
    const feed = new SqliteFeed({ path, clock: () => 1, logger });
    const url = serve(new FeedEndpoint({ feed, logger }).handle);
    const http = new HttpFeed({ url }, PATIENT_MS);
    await http.send(APP, batch(item(envelope(1))));

    const other = new Database(path);
    other.run('BEGIN EXCLUSIVE');
    const refused = await refusal(http.send(APP, batch(item(envelope(2)))));
    other.run('COMMIT');
    other.close();
    await http.send(APP, batch(item(envelope(2))));
    await http.send(APP, batch(item(envelope(2))));

    expect(refused).toBe('unavailable: шина ответила 500');
    const found = await http.from(APP).read(PUB, null);
    expect(found).toMatchObject({
      events: [{ envelope: envelope(1) }, { envelope: envelope(2) }],
      publisher: { run: 'r1', mark: 3 },
    });
  });
});

describe('HttpFeed: сборка', () => {
  test.each(['ftp://bus', 'bus', ''])('адрес «%s» — отказ', (url) => {
    expect(() => new HttpFeed({ url })).toThrow();
  });

  test('не тот протокол — отказ называет HttpFeed и адрес', () => {
    expect(() => new HttpFeed({ url: 'ftp://bus' })).toThrow(
      'HttpFeed: адрес не http — ftp://bus',
    );
  });

  test.each(['http://bus/?a=1', 'http://bus#h', 'http://bus?'])(
    'адрес «%s» с параметрами или якорем — отказ',
    (url) => {
      expect(() => new HttpFeed({ url })).toThrow(
        `HttpFeed: в адресе лишнее после пути — ${url}`,
      );
    },
  );

  test('https принимается; лишний ключ — не по типу', () => {
    expect(new HttpFeed({ url: 'https://bus' })).toBeDefined();
    const wrong = () =>
      // @ts-expect-error имя приложения — не настройка клиента
      new HttpFeed({ url: 'http://bus', app: 'школа' });
    expect(wrong).toBeFunction();
  });
});
