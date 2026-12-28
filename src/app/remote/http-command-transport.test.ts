import { afterEach, describe, expect, test } from 'bun:test';
import {
  Caller,
  DelegateCaller,
  GuestCaller,
  type Identified,
  SystemCaller,
  UserCaller,
} from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import { testAppContext } from '#core/testing/app-context';
import { HttpCommandTransport } from './http-command-transport';
import { ReadNoteUcDef } from './notebook.test-kit';

/** Метки, которых не должно быть в логе: вход команды и тело ответа. */
const INPUT = 'метка-входа';
const BODY = 'метка-ответа';
const PASSWORD = 'метка-пароля';
const command = ReadNoteUcDef.command({ text: INPUT });
const trace = Trace.fromRequest({ requestId: 'r-1' });
const guest = new GuestCaller();

const servers: { stop(force?: boolean): unknown }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

function serve(handle: (request: Request) => Response | Promise<Response>) {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: handle,
  });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

function client(url: string, timeoutMs?: number, app = 'школа') {
  const context = testAppContext();
  const transport = new HttpCommandTransport<Identified>({
    url,
    app,
    logger: context.app.logger,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  return { transport, logs: context.logs };
}

const send = (
  transport: HttpCommandTransport,
  caller: Caller = guest,
  t: Trace = trace,
) => transport.send('notebook', command, caller, t);

const unavailable = {
  ok: false,
  error: {
    code: 'SERVICE_UNAVAILABLE',
    kind: 'internal',
    payload: { service: 'notebook' },
  },
} as const;

/** Что получил сервис: заголовки — разобранными. */
function recording() {
  const seen: {
    method: string;
    path: string;
    type: string | null;
    app: string | null;
    body: unknown;
    caller: unknown;
    trace: unknown;
  }[] = [];
  const url = serve(async (request) => {
    const header = (name: string) =>
      JSON.parse(decodeURIComponent(request.headers.get(name) ?? ''));
    seen.push({
      method: request.method,
      path: new URL(request.url).pathname,
      type: request.headers.get('content-type'),
      app: request.headers.get('dmg-app'),
      body: await request.json(),
      caller: header('dmg-caller'),
      trace: header('dmg-trace'),
    });
    return Response.json({ ok: true, value: 1 });
  });
  return { url, seen };
}

describe('HttpCommandTransport: запрос', () => {
  test('метод, путь, тело и заголовки; канал — приложение, прежний — в посетителе', async () => {
    const { url, seen } = recording();
    const { transport } = client(`${url}//`);
    const t = Trace.fromRequest({
      requestId: 'r-2',
      channel: { name: 'telegram', visitorId: 'гость-7' },
    });

    const res = await send(transport, guest, t);

    expect(res).toEqual({ ok: true, value: 1 });
    const [request] = seen;
    expect(request).toMatchObject({
      method: 'POST',
      path: '/api/notebook',
      type: 'application/json',
      app: encodeURIComponent('школа'),
      body: command,
    });
    expect(Caller.fromJSON(request?.caller)).toBeInstanceOf(GuestCaller);
    expect(Trace.fromJSON(request?.trace).toJSON()).toEqual({
      cause: { kind: 'request', requestId: 'r-2' },
      correlationId: 'r-2',
      channel: { name: 'школа', visitorId: 'telegram:гость-7' },
    });
  });

  test('без visitorId у канала — только имя приложения', async () => {
    const { url, seen } = recording();
    const { transport } = client(url);
    const t = Trace.fromRequest({
      requestId: 'r-3',
      channel: { name: 'web' },
    });

    await send(transport, guest, t);
    await send(transport, guest, trace);

    expect(seen.map((s) => Trace.fromJSON(s.trace).channel)).toEqual([
      { name: 'школа' },
      { name: 'школа' },
    ]);
  });

  test('от субъекта едет только uuid: человек, заместитель, система с person', async () => {
    const rich = (uuid: string) => ({ uuid, roles: ['ADMIN'] });
    const delegate = new DelegateCaller(rich('p'), rich('a'), 'd-1', true);
    const from = { kind: 'useCase', module: 'diary', name: 'peek' } as const;
    const { url, seen } = recording();
    const { transport } = client(url);

    await send(transport, new UserCaller(rich('u')));
    await send(transport, delegate);
    await send(transport, new SystemCaller(from, delegate));
    await send(transport, new SystemCaller(from));

    const wireDelegate = {
      kind: 'delegate',
      principal: { uuid: 'p' },
      actor: { uuid: 'a' },
      delegationId: 'd-1',
      readOnly: true,
    };
    expect(seen.map((s) => s.caller)).toEqual([
      { kind: 'user', user: { uuid: 'u' } },
      wireDelegate,
      { kind: 'system', from, person: wireDelegate },
      { kind: 'system', from },
    ]);
  });
});

/** Ответ, тело которого обрывается на середине и не кончается. */
const hanging = () =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`{"ok":"${BODY}`));
      },
    }),
  );

type Failure = [
  name: string,
  answer: () => Response | Promise<Response>,
  reason: string,
  meta: Record<string, unknown>,
];

/** Случаи тайм-аута: короткий предел клиента — только им. */
const timeouts: Failure[] = [
  [
    'тайм-аут до ответа',
    () => Bun.sleep(500).then(() => Response.json({ ok: true })),
    'нет ответа',
    { name: 'TimeoutError' },
  ],
  ['тайм-аут посреди тела', hanging, 'нет ответа', { name: 'TimeoutError' }],
];

/** Остальные — с пределом по умолчанию: под нагрузкой ответ идёт долго. */
const failures: Failure[] = [
  [
    'HTML с 502',
    () => new Response(`<html>${BODY}`, { status: 502 }),
    'не JSON',
    { status: 502 },
  ],
  ['null', () => Response.json(null), 'ответ не по протоколу', { status: 200 }],
  [
    'строка',
    () => Response.json(BODY),
    'ответ не по протоколу',
    { status: 200 },
  ],
  [
    'отказ без ошибки',
    () => Response.json({ ok: false, junk: BODY }),
    'ответ не по протоколу',
    { status: 200 },
  ],
  [
    'тело больше предела',
    () => Response.json({ ok: true, value: BODY.repeat(1024 * 1024) }),
    'тело больше предела',
    { status: 200 },
  ],
  ...(['SERVER_INTERNAL', 'OUTPUT_VALIDATION'] as const).map(
    (code): Failure => [
      code,
      () =>
        Response.json(
          {
            ok: false,
            error: { code, kind: 'internal', payload: BODY },
          },
          { status: 500 },
        ),
      'сбой в сервисе',
      { status: 500, code },
    ],
  ),
];

function expectUnavailable(
  res: unknown,
  logs: ReturnType<typeof client>['logs'],
  reason: string,
  meta: Record<string, unknown>,
) {
  expect(res).toEqual(unavailable);
  expect(logs).toHaveLength(1);
  expect(logs[0]).toMatchObject({
    level: 'warn',
    source: 'notebook.readNote',
    message: `Сервис недоступен: ${reason}`,
    meta,
  });
  expect(logs[0]?.meta).not.toHaveProperty('stack');
  const written = JSON.stringify(logs);
  expect(written).not.toContain(INPUT);
  expect(written).not.toContain(BODY);
}

describe('HttpCommandTransport: сбои', () => {
  test.each(timeouts)('%s', async (_name, handle, reason, meta) => {
    const { transport, logs } = client(serve(handle), 100);

    const res = await send(transport);

    expectUnavailable(res, logs, reason, meta);
  });

  test.each(failures)('%s', async (_name, handle, reason, meta) => {
    const { transport, logs } = client(serve(handle));

    const res = await send(transport);

    expectUnavailable(res, logs, reason, meta);
  });

  test('порт закрыт', async () => {
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => new Response(),
    });
    const url = `http://user:${PASSWORD}@127.0.0.1:${server.port}`;
    server.stop(true);
    const { transport, logs } = client(url);

    const res = await send(transport);

    expectUnavailable(res, logs, 'нет ответа', {
      message: expect.stringContaining('ECONNREFUSED'),
    });
    expect(JSON.stringify(logs)).not.toContain(PASSWORD);
  });

  test('307 — отказ, по адресу не идём', async () => {
    let requests = 0;
    const url = serve(() => {
      requests += 1;
      return new Response(null, {
        status: 307,
        headers: { location: '/api/notebook' },
      });
    });
    const { transport, logs } = client(url);

    const res = await send(transport);

    expectUnavailable(res, logs, 'редирект', { status: 307 });
    expect(requests).toBe(1);
  });

  test('статус 299 с телом-Result — ответ, а не редирект', async () => {
    const url = serve(() =>
      Response.json({ ok: true, value: 1 }, { status: 299 }),
    );
    const { transport } = client(url);

    expect(await send(transport)).toEqual({ ok: true, value: 1 } as never);
  });

  test.each([300, 302, 399])(
    'статус %i с телом-Result — редирект, не ответ',
    async (status) => {
      const url = serve(() =>
        Response.json({ ok: true, value: BODY }, { status }),
      );
      const { transport, logs } = client(url);

      const res = await send(transport);

      expectUnavailable(res, logs, 'редирект', { status });
    },
  );

  test('соединение не берётся из пула', async () => {
    let connections = 0;
    // Второй запрос по тому же соединению — обрыв: так делает сервер, уже
    // закрывший простаивающее соединение.
    const server = Bun.listen<{ requests: number }>({
      hostname: '127.0.0.1',
      port: 0,
      socket: {
        open(socket) {
          connections += 1;
          socket.data = { requests: 0 };
        },
        data(socket, chunk) {
          if (!chunk.toString().includes('POST ')) return;
          socket.data.requests += 1;
          if (socket.data.requests > 1) {
            socket.end();
            return;
          }
          socket.write(
            'HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 11\r\n\r\n{"ok":true}',
          );
        },
      },
    });
    servers.push(server);
    const { transport } = client(`http://127.0.0.1:${server.port}`);

    const results = [await send(transport), await send(transport)];

    expect(results).toEqual([{ ok: true }, { ok: true }] as never);
    expect(connections).toBe(2);
  });

  test.each([
    [400, { code: 'NOTE_BAD', kind: 'validation', payload: { id: '1' } }],
    [409, { code: 'NOTE_TAKEN', kind: 'conflict', payload: { id: '1' } }],
    [500, unavailable.error],
  ])('отказ со статусом %i — как есть, лог пуст', async (status, error) => {
    const url = serve(() => Response.json({ ok: false, error }, { status }));
    const { transport, logs } = client(url);

    const res = await send(transport);

    expect(res).toEqual({ ok: false, error } as never);
    expect(logs).toEqual([]);
  });

  test('OPERATION_NOT_FOUND — как есть и warn', async () => {
    const error = {
      code: 'OPERATION_NOT_FOUND',
      kind: 'not_found',
      payload: { module: 'notebook', uc: 'readNote' },
    } as const;
    const url = serve(() =>
      Response.json({ ok: false, error }, { status: 404 }),
    );
    const { transport, logs } = client(url);

    const res = await send(transport);

    expect(res).toEqual({ ok: false, error });
    expect(logs).toEqual([
      {
        level: 'warn',
        source: 'notebook.readNote',
        message: 'Сервис не знает операцию',
        meta: { status: 404 },
      },
    ]);
  });
});

describe('HttpCommandTransport: конструктор', () => {
  test.each([
    ['ftp://host', 'школа', 'адрес не http — ftp://host'],
    ['http://host?a=1', 'школа', 'в адресе лишнее после пути'],
    ['http://host#h', 'школа', 'в адресе лишнее после пути'],
    ['не адрес', 'школа', 'Invalid URL'],
    ['http://127.0.0.1', '', 'нет имени приложения'],
  ])('бросает: %s, приложение «%s»', (url, app, message) => {
    expect(() => client(url, undefined, app)).toThrow(message);
  });

  test.each([0, -1, 1.5, Number.NaN, Infinity, '10', null])(
    'бросает: pauseMs %p',
    (pauseMs) => {
      const build = () =>
        new HttpCommandTransport({
          url: 'http://127.0.0.1',
          app: 'школа',
          logger: testAppContext().app.logger,
          pauseMs: pauseMs as number,
        });

      expect(build).toThrow(
        `HttpCommandTransport: pauseMs — нужно целое от 1 (мс), получено ${pauseMs}; пауза не нужна — не задавай`,
      );
    },
  );

  test('https принимается', () => {
    expect(() => client('https://host/base/')).not.toThrow();
  });
});
