import { describe, expect, test } from 'bun:test';
import { ok } from '#core/kernel/result/result';
import { testAppContext } from '#core/testing/app-context';
import { testUuid } from '#core/testing/test-uuid';
import type { FeedCursor, FeedPage, FeedSource } from '../feed/feed.types';
import { CommandEndpoint, type EndpointApi } from './command-endpoint';
import { NotebookRemoteDef } from './notebook.test-kit';

const APP = 'школа';
const NAMED = { 'dmg-app': encodeURIComponent(APP) };
const COMMAND = JSON.stringify({ uc: 'readNote', input: { text: 'a' } });
const SECRET = 'метка-сбоя';

const json = (value: unknown) => encodeURIComponent(JSON.stringify(value));
const CALLER = json({ kind: 'user', user: { uuid: 'u' } });
const trace = (channel?: { name: string; visitorId?: string }) =>
  json({
    cause: { kind: 'request', requestId: 'r' },
    correlationId: 'r',
    ...(channel === undefined ? {} : { channel }),
  });

const PAGE: FeedPage = {
  kind: 'page',
  events: [{ seq: 3, envelope: { eventId: testUuid(3) } }],
  next: { seq: 3, eventId: testUuid(3) },
};

type Identify = (
  request: Request,
) => string | undefined | Promise<string | undefined>;

/** Вход с лентой; `reads` — вызовы `read`, `calls` — что дошло до `api`. */
function endpoint(
  options: { identify?: Identify; read?: FeedSource['read'] } = {},
) {
  const reads: [string, FeedCursor | null | undefined][] = [];
  const calls: { channel: unknown }[] = [];
  const { app, logs, oplog } = testAppContext();
  const api: EndpointApi = {
    dispatchByName: async (_module, _command, _caller, t) => {
      calls.push({ channel: t.toJSON().channel });
      return ok(1);
    },
  };
  const feed: FeedSource = {
    read: (name, after) => {
      reads.push([name, after]);
      return options.read?.(name, after) ?? Promise.resolve(PAGE);
    },
  };
  const { handle } = new CommandEndpoint(api, [NotebookRemoteDef], app.logger, {
    feed,
    ...(options.identify === undefined ? {} : { identify: options.identify }),
  });
  return { handle, reads, calls, logs, oplog };
}

const get = (query = '', headers: Record<string, string> = NAMED) =>
  new Request(`http://service/feed${query}`, { headers });

const command = (
  headers: Record<string, string>,
  body: string = COMMAND,
): Request =>
  new Request('http://service/api/notebook', {
    method: 'POST',
    headers,
    body,
  });

const sent = (extra: Record<string, string> = {}) => ({
  'dmg-caller': CALLER,
  'dmg-trace': trace(),
  ...extra,
});

describe('CommandEndpoint: лента', () => {
  test('страница уходит как есть; чтение — без записей в лог и журнал', async () => {
    const { handle, reads, logs, oplog } = endpoint();

    const response = await handle(get());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(PAGE);
    expect(reads).toEqual([[APP, undefined]]);
    expect(logs).toEqual([]);
    expect(oplog.records).toEqual([]);
  });

  test.each<[string, FeedCursor | null | undefined]>([
    ['', undefined],
    ['?last=x', undefined],
    ['?after=0', null],
    [`?after=7&last=${testUuid(7)}`, { seq: 7, eventId: testUuid(7) }],
    ['?after=0&last=x', { seq: 0, eventId: 'x' }],
  ])('запрос %s — своя закладка в read', async (query, after) => {
    const { handle, reads } = endpoint();

    expect((await handle(get(query))).status).toBe(200);
    expect(reads).toStrictEqual([[APP, after]]);
  });

  test.each([
    '?after=',
    '?after=-1&last=x',
    '?after=1.5&last=x',
    '?after=1e3&last=x',
    '?after=0x1&last=x',
    '?after=+1&last=x',
    '?after=9007199254740993&last=x',
    '?after=abc',
    '?after=7',
    '?after=7&last=',
  ])('запрос %s — 400 и warn', async (query) => {
    const { handle, reads, logs } = endpoint();

    const response = await handle(get(query));

    expect(response.status).toBe(400);
    expect(await response.text()).toBe('неверная закладка');
    expect(reads).toEqual([]);
    expect(logs).toMatchObject([{ level: 'warn', source: 'api.feed' }]);
  });

  test('не GET — 405 с allow', async () => {
    const { handle, reads } = endpoint();

    const response = await handle(
      new Request('http://service/feed', { method: 'POST', headers: NAMED }),
    );

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET');
    expect(await response.text()).toBe('только GET');
    expect(reads).toEqual([]);
  });

  test('ленты у входа нет — 404 и на GET, и на POST', async () => {
    const { app } = testAppContext();
    const api: EndpointApi = { dispatchByName: async () => ok(1) };
    const { handle } = new CommandEndpoint(api, [], app.logger);

    for (const method of ['GET', 'POST']) {
      const response = await handle(
        new Request('http://service/feed', { method, headers: NAMED }),
      );
      expect(response.status).toBe(404);
      expect(await response.text()).toBe('нет такого адреса');
    }
  });

  test.each(['/feed/', '/feed/x', '/x/feed'])('путь %s — 404', async (path) => {
    const { handle, reads } = endpoint();

    const response = await handle(
      new Request(`http://service${path}`, { headers: NAMED }),
    );

    expect(response.status).toBe(404);
    expect(reads).toEqual([]);
  });

  test('лента не прочиталась — 500 без текста сбоя и error', async () => {
    const { handle, logs } = endpoint({
      read: async () => {
        throw new Error(SECRET);
      },
    });

    const response = await handle(get());

    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain(SECRET);
    expect(logs).toMatchObject([{ level: 'error', source: 'api.feed' }]);
    expect(JSON.stringify(logs)).toContain(SECRET);
  });
});

describe('CommandEndpoint: кто спрашивает', () => {
  const refusals: [string, Record<string, string>, Identify | undefined][] = [
    ['нет ни имени, ни следа', {}, undefined],
    ['след без канала', { 'dmg-trace': trace() }, undefined],
    ['канал без имени', { 'dmg-trace': trace({ name: '' }) }, undefined],
    ['битый след', { 'dmg-trace': '%' }, undefined],
    [
      'битый dmg-app при годном следе',
      { 'dmg-app': '%E0%A4%A', 'dmg-trace': trace({ name: APP }) },
      undefined,
    ],
    [
      'пустой dmg-app при годном следе',
      { 'dmg-app': '', 'dmg-trace': trace({ name: APP }) },
      undefined,
    ],
    ['identify — undefined', NAMED, () => undefined],
    ['identify — пустая строка', NAMED, async () => ''],
  ];

  test.each(refusals)('%s — 401 ленте и команде', async (_name, extra, who) => {
    const { handle, reads, calls, logs } = endpoint(
      who === undefined ? {} : { identify: who },
    );
    const own = { 'dmg-caller': CALLER, ...extra };

    const responses = [
      await handle(get('', extra)),
      await handle(command(own)),
    ];

    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(await response.text()).toBe('приложение не названо');
    }
    expect([reads, calls]).toEqual([[], []]);
    expect(logs.map((l) => [l.level, l.source])).toEqual([
      ['warn', 'api.feed'],
      ['warn', 'api.notebook'],
    ]);
    expect(JSON.stringify(logs)).not.toContain('E0%A4');
  });

  test.each<[string, Identify]>([
    [
      'бросает',
      () => {
        throw new Error(SECRET);
      },
    ],
    ['отклоняет', () => Promise.reject(new Error(SECRET))],
  ])(
    'identify %s — 500 без текста наружу, error, дальше не идёт',
    async (_name, identify) => {
      const { handle, reads, calls, logs } = endpoint({ identify });

      const feed = await handle(get());
      const api = await handle(command(sent(NAMED)));

      for (const response of [feed, api]) {
        expect(response.status).toBe(500);
        expect(await response.json()).toEqual({
          ok: false,
          error: { code: 'SERVER_INTERNAL', kind: 'internal' },
        });
      }
      expect([reads, calls]).toEqual([[], []]);
      expect(logs.map((l) => l.level)).toEqual(['error', 'error']);
    },
  );

  test('имя проверяется раньше тела: негодное тело без имени — 401', async () => {
    const { handle } = endpoint();

    const response = await handle(command({}, '{'));

    expect(response.status).toBe(401);
  });

  test('identify прочитала тело — 400 и warn, с clone() команда проходит', async () => {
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

    const refused = await read.handle(command(sent(NAMED)));
    const passed = await cloned.handle(command(sent(NAMED)));

    expect(refused.status).toBe(400);
    expect(await refused.text()).toBe('тело не прочиталось');
    expect(read.calls).toEqual([]);
    expect(read.logs).toMatchObject([
      { level: 'warn', source: 'api.notebook' },
    ]);
    expect(passed.status).toBe(200);
  });

  test('без dmg-app имя — канал следа: прежний клиент читает и командует', async () => {
    const { handle, reads, calls } = endpoint();
    const old = {
      'dmg-caller': CALLER,
      'dmg-trace': trace({ name: 'бот', visitorId: 'telegram:7' }),
    };

    await handle(get('', old));
    const response = await handle(command(old));

    expect(response.status).toBe(200);
    expect(reads).toEqual([['бот', undefined]]);
    expect(calls).toEqual([
      { channel: { name: 'бот', visitorId: 'telegram:7' } },
    ]);
  });

  test('имя названо, а след битый — 400, как раньше', async () => {
    const { handle, calls } = endpoint();

    const response = await handle(
      command({ ...NAMED, 'dmg-caller': CALLER, 'dmg-trace': '%' }),
    );

    expect(response.status).toBe(400);
    expect(calls).toEqual([]);
  });

  test('проверенное имя заменяет имя канала, посетитель остаётся', async () => {
    const asked: string[] = [];
    const { handle, reads, calls } = endpoint({
      identify: async (request) => {
        asked.push(request.headers.get('x-key') ?? '');
        return 'по-ключу';
      },
    });
    const key = { 'x-key': 'k' };

    await handle(get('', { ...NAMED, ...key }));
    await handle(
      command(
        sent({
          ...key,
          ...NAMED,
          'dmg-trace': trace({ name: APP, visitorId: 'telegram:7' }),
        }),
      ),
    );

    expect(asked).toEqual(['k', 'k']);
    expect(reads).toEqual([['по-ключу', undefined]]);
    expect(calls).toEqual([
      { channel: { name: 'по-ключу', visitorId: 'telegram:7' } },
    ]);
  });

  test('identify не зовётся на чужой путь и метод', async () => {
    let asked = 0;
    const { handle } = endpoint({
      identify: () => {
        asked += 1;
        return APP;
      },
    });

    await handle(new Request('http://service/nope'));
    await handle(new Request('http://service/feed', { method: 'PUT' }));
    await handle(new Request('http://service/api/notebook'));

    expect(asked).toBe(0);
  });

  test('четвёртый аргумент — только feed и identify', () => {
    const { logger } = testAppContext().app;
    const api: EndpointApi = { dispatchByName: async () => ok(1) };
    const wrong = () => [
      // @ts-expect-error опечатка в ключе
      new CommandEndpoint(api, [], logger, { identity: () => APP }),
      // @ts-expect-error лента без read
      new CommandEndpoint(api, [], logger, { feed: {} }),
    ];
    expect(wrong).toBeFunction();
  });
});
