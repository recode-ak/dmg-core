import { describe, expect, test } from 'bun:test';
import { ok } from '#core/kernel/result/result';
import { testAppContext } from '#core/testing/app-context';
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

type Identify = (
  request: Request,
) => string | undefined | Promise<string | undefined>;

/** Вход; `calls` — что дошло до `api`. */
function endpoint(options: { identify?: Identify } = {}) {
  const calls: { channel: unknown }[] = [];
  const { app, logs } = testAppContext();
  const api: EndpointApi = {
    dispatchByName: async (_module, _command, _caller, t) => {
      calls.push({ channel: t.toJSON().channel });
      return ok(1);
    },
  };
  const { handle } = new CommandEndpoint(api, [NotebookRemoteDef], app.logger, {
    ...(options.identify === undefined ? {} : { identify: options.identify }),
  });
  return { handle, calls, logs };
}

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

  test.each(refusals)('%s — 401', async (_name, extra, who) => {
    const { handle, calls, logs } = endpoint(
      who === undefined ? {} : { identify: who },
    );

    const response = await handle(command({ 'dmg-caller': CALLER, ...extra }));

    expect(response.status).toBe(401);
    expect(await response.text()).toBe('приложение не названо');
    expect(calls).toEqual([]);
    expect(logs.map((l) => [l.level, l.source])).toEqual([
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
      const { handle, calls, logs } = endpoint({ identify });

      const response = await handle(command(sent(NAMED)));

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        ok: false,
        error: { code: 'SERVER_INTERNAL', kind: 'internal' },
      });
      expect(calls).toEqual([]);
      expect(logs.map((l) => l.level)).toEqual(['error']);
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

  test('без dmg-app имя — канал следа: прежний клиент командует', async () => {
    const { handle, calls } = endpoint();
    const old = {
      'dmg-caller': CALLER,
      'dmg-trace': trace({ name: 'бот', visitorId: 'telegram:7' }),
    };

    const response = await handle(command(old));

    expect(response.status).toBe(200);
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
    const { handle, calls } = endpoint({
      identify: async (request) => {
        asked.push(request.headers.get('x-key') ?? '');
        return 'по-ключу';
      },
    });

    await handle(
      command(
        sent({
          'x-key': 'k',
          ...NAMED,
          'dmg-trace': trace({ name: APP, visitorId: 'telegram:7' }),
        }),
      ),
    );

    expect(asked).toEqual(['k']);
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
    await handle(new Request('http://service/api/notebook'));

    expect(asked).toBe(0);
  });

  test.each(['GET', 'POST'])(
    '%s /feed — 404, как любой чужой путь',
    async (method) => {
      const { handle, calls, logs } = endpoint();

      const response = await handle(
        new Request('http://service/feed', { method, headers: NAMED }),
      );

      expect(response.status).toBe(404);
      expect(await response.text()).toBe('нет такого адреса');
      expect([calls, logs]).toEqual([[], []]);
    },
  );

  test('четвёртый аргумент — только identify', () => {
    const { logger } = testAppContext().app;
    const api: EndpointApi = { dispatchByName: async () => ok(1) };
    const wrong = () => [
      // @ts-expect-error опечатка в ключе
      new CommandEndpoint(api, [], logger, { identity: () => APP }),
      // @ts-expect-error событий вход не отдаёт
      new CommandEndpoint(api, [], logger, { feed: {} }),
    ];
    expect(wrong).toBeFunction();
  });
});
