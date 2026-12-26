import { afterEach, describe, expect, test } from 'bun:test';
import { ok } from '#core/kernel/result/result';
import { testAppContext } from '#core/testing/app-context';
import { eventFeedContract } from '#core/testing/event-feed-contract';
import { testUuid } from '#core/testing/test-uuid';
import { CommandEndpoint, type EndpointApi } from '../remote/command-endpoint';
import { MAX_BODY_BYTES } from '../remote/command-wire';
import { SqliteEventFeed } from '../sqlite/sqlite-event-feed';
import { FeedSourceError } from './feed-source-error';
import { HttpFeedSource } from './http-feed-source';

const APP = 'школа';
/** Метка тела ответа: ни в `reason`, ни в тексте ошибки её быть не должно. */
const BODY = 'метка-ответа';

const servers: { stop(force?: boolean): unknown }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

function listen(handle: (request: Request) => Response | Promise<Response>) {
  return Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: handle });
}

function serve(handle: (request: Request) => Response | Promise<Response>) {
  const server = listen(handle);
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

const api: EndpointApi = { dispatchByName: async () => ok(1) };

eventFeedContract({
  name: 'SqliteEventFeed через HttpFeedSource',
  open: ({ dir, clock }) => {
    const feed = new SqliteEventFeed(dir.file('feed.db'), clock);
    const { logger } = testAppContext().app;
    const { handle } = new CommandEndpoint(api, [], logger, { feed });
    const server = listen(handle);
    return {
      feed,
      // Под нагрузкой запись на диск внутри сервиса длиннее срока в 3 с.
      source: new HttpFeedSource(
        { url: `http://127.0.0.1:${server.port}` },
        25_000,
      ),
      close: () => server.stop(true),
    };
  },
}).describe();

const cursor = (seq: number) => ({ seq, eventId: testUuid(seq) });
const event = (seq: number) => ({ seq, envelope: { eventId: testUuid(seq) } });
const page = (seqs: number[], next: number | null) => ({
  kind: 'page' as const,
  events: seqs.map(event),
  next: next === null ? null : cursor(next),
});

const answering = (body: unknown, status = 200) =>
  new HttpFeedSource({
    url: serve(() =>
      typeof body === 'string'
        ? new Response(body, { status })
        : Response.json(body, { status }),
    ),
  });

/** Отказ `read`: вид и слова; тела ответа в нём нет. */
async function refusal(read: Promise<unknown>) {
  const error = await read.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof FeedSourceError)) {
    throw new Error(`не FeedSourceError: ${String(error)}`);
  }
  expect(`${error.message} ${error.reason}`).not.toContain(BODY);
  return [error.kind, error.reason];
}

describe('HttpFeedSource: запрос', () => {
  test('путь, параметры и имя приложения; хвостовой / адреса лишний', async () => {
    const seen: [string, string, string | null][] = [];
    const url = serve((request) => {
      const { pathname, search } = new URL(request.url);
      seen.push([
        request.method,
        `${pathname}${search}`,
        request.headers.get('dmg-app'),
      ]);
      return Response.json(page([], 9));
    });
    const source = new HttpFeedSource({ url: `${url}//` });

    await source.read(APP);
    await source.read(APP, null);
    await source.read(APP, { seq: 7, eventId: 'a&b c' });

    const name = encodeURIComponent(APP);
    expect(seen).toEqual([
      ['GET', '/feed', name],
      ['GET', '/feed?after=0', name],
      ['GET', '/feed?after=7&last=a%26b+c', name],
    ]);
  });

  test.each(['ftp://service', 'service', ''])(
    'адрес «%s» — отказ конструктора',
    (url) => {
      expect(() => new HttpFeedSource({ url })).toThrow();
    },
  );

  test('не тот протокол — отказ называет адрес', () => {
    expect(() => new HttpFeedSource({ url: 'ftp://service' })).toThrow(
      'HttpFeedSource: адрес не http — ftp://service',
    );
  });

  test.each(['http://service/?a=1', 'http://service#h', 'http://service?'])(
    'адрес «%s» с параметрами или якорем — отказ конструктора',
    (url) => {
      expect(() => new HttpFeedSource({ url })).toThrow(
        `HttpFeedSource: в адресе лишнее после пути — ${url}`,
      );
    },
  );

  test('https принимается; лишний ключ — не по типу', () => {
    expect(new HttpFeedSource({ url: 'https://service' })).toBeDefined();
    const wrong = () =>
      // @ts-expect-error сроков у ленты нет
      new HttpFeedSource({ url: 'http://service', timeoutMs: 1 });
    expect(wrong).toBeFunction();
  });
});

describe('HttpFeedSource: отказы', () => {
  test.each([
    [400, 'setup', 'сервис не принял запрос (400)'],
    [401, 'setup', 'сервис не принял имя приложения (401)'],
    [404, 'setup', 'у сервиса нет ленты (404)'],
    [403, 'unavailable', 'сервис ответил 403'],
    [405, 'unavailable', 'сервис ответил 405'],
    [500, 'unavailable', 'сервис ответил 500'],
    [503, 'unavailable', 'сервис ответил 503'],
    [201, 'unavailable', 'сервис ответил 201'],
    [299, 'unavailable', 'сервис ответил 299'],
    [300, 'unavailable', 'редирект'],
    [399, 'unavailable', 'редирект'],
  ])('статус %d — %s', async (status, kind, reason) => {
    const source = answering(BODY, status);

    expect(await refusal(source.read(APP))).toEqual([kind, reason]);
  });

  test('редирект — не идём, и годная страница по нему не ответ', async () => {
    let followed = 0;
    const url = serve((request) => {
      if (new URL(request.url).pathname === '/other') {
        followed += 1;
        return Response.json(page([], null));
      }
      return new Response(null, {
        status: 307,
        headers: { location: '/other' },
      });
    });

    expect(await refusal(new HttpFeedSource({ url }).read(APP))).toEqual([
      'unavailable',
      'редирект',
    ]);
    expect(followed).toBe(0);
  });

  test('нет связи', async () => {
    const server = listen(() => new Response(''));
    const url = `http://127.0.0.1:${server.port}`;
    await server.stop(true);

    expect(await refusal(new HttpFeedSource({ url }).read(APP))).toEqual([
      'unavailable',
      'нет ответа (ECONNREFUSED)',
    ]);
  });

  test('обрыв посреди тела', async () => {
    const server = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: {
        data(socket) {
          socket.write('HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\n{"kind"');
          setTimeout(() => socket.end(), 50);
        },
      },
    });
    servers.push(server);
    const source = new HttpFeedSource({
      url: `http://127.0.0.1:${server.port}`,
    });

    expect(await refusal(source.read(APP))).toEqual([
      'unavailable',
      'нет ответа (ECONNRESET)',
    ]);
  });

  test('ответа нет 3 с', async () => {
    const url = serve(async () => {
      await Bun.sleep(3500);
      return Response.json(page([], null));
    });
    const started = performance.now();

    expect(await refusal(new HttpFeedSource({ url }).read(APP))).toEqual([
      'unavailable',
      'нет ответа (TimeoutError)',
    ]);
    // Сверху срок держит сервер: опоздавший ответ годен.
    expect(performance.now() - started).toBeGreaterThanOrEqual(2900);
  }, 10_000);

  test.each([
    ['не JSON', `{ ${BODY}`, 'не JSON'],
    [
      'тело больше предела',
      `"${'x'.repeat(MAX_BODY_BYTES)}"`,
      'тело больше предела',
    ],
  ])('%s', async (_name, body, reason) => {
    const source = answering(body);

    expect(await refusal(source.read(APP))).toEqual(['unavailable', reason]);
  });

  test.each<[string, unknown, ReturnType<typeof cursor> | null | undefined]>([
    ['не объект', [BODY], undefined],
    ['чужой kind', { kind: BODY }, undefined],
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
      'lost для «было пусто», а лента пуста',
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

    expect(await refusal(source.read(APP, after))).toEqual([
      'unavailable',
      'ответ не по протоколу',
    ]);
  });

  test.each<[string, unknown, ReturnType<typeof cursor> | null | undefined]>([
    ['первое подключение', page([], 9), undefined],
    ['пустая лента', page([], null), null],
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
    ['lost пустой ленты', { kind: 'lost', head: null }, cursor(5)],
  ])('законный ответ: %s', async (_name, body, after) => {
    const source = answering(body);

    expect(await source.read(APP, after)).toStrictEqual(body as never);
  });

  test('лишние поля срезаются, конверт — как есть', async () => {
    const envelope = { eventId: 'e', extra: { deep: 1 } };
    const source = answering({
      kind: 'page',
      events: [{ seq: 1, envelope, note: BODY }],
      next: { ...cursor(1), note: BODY },
      note: BODY,
    });

    expect(await source.read(APP, null)).toStrictEqual({
      kind: 'page',
      events: [{ seq: 1, envelope }],
      next: cursor(1),
    });
  });
});
