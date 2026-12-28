import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { GuestCaller, UserCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import { testAppContext } from '#core/testing/app-context';
import { ApiApp } from '../api-app/api-app';
import { ModuleApi } from '../client/module-api';
import { HttpCommandTransport } from './http-command-transport';
import {
  NotebookRemoteDef,
  ReadNoteUcDef,
  WriteNoteUcDef,
} from './notebook.test-kit';
import { remoteModule } from './remote-module';

const PAUSE = 10_000;
const command = ReadNoteUcDef.command({ text: 'a' });
const trace = Trace.fromRequest({ requestId: 'r-1' });
const guest = new GuestCaller();

const servers: { stop(force?: boolean): unknown }[] = [];
const spies: { mockRestore(): void }[] = [];
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  for (const server of servers.splice(0)) server.stop(true);
});

/** Часы паузы: идут только когда их двигает тест. */
function clock() {
  const time = { now: 1000 };
  spies.push(spyOn(performance, 'now').mockImplementation(() => time.now));
  return time;
}

const silent = () => new DOMException('срок', 'TimeoutError');
const refused = () =>
  Object.assign(new TypeError('ECONNREFUSED: закрыто'), {
    code: 'ECONNREFUSED',
  });
const value = { ok: true, value: 1 } as const;
const reply = () => Response.json(value);

/** Сеть теста: каждый `fetch` берёт следующий исход, дальше — ответ. */
function network(...outcomes: (Response | Error)[]) {
  const spy = spyOn(globalThis, 'fetch').mockImplementation((async () => {
    const outcome = outcomes.shift() ?? reply();
    if (outcome instanceof Error) throw outcome;
    return outcome;
  }) as unknown as typeof fetch);
  spies.push(spy);
  return spy;
}

function client(spec: { pauseMs?: number; timeoutMs?: number; url?: string }) {
  const context = testAppContext();
  const transport = new HttpCommandTransport({
    url: 'http://service.test',
    app: 'shop',
    logger: context.app.logger,
    ...spec,
  });
  const send = (module = 'notebook') =>
    transport.send(module, command, guest, trace);
  return { context, transport, send, logs: context.logs };
}

const unavailable = (service = 'notebook') =>
  ({
    ok: false,
    error: {
      code: 'SERVICE_UNAVAILABLE',
      kind: 'internal',
      payload: { service },
    },
  }) as const;

const metas = (logs: ReturnType<typeof client>['logs']) =>
  logs.map((l) => l.meta as Record<string, unknown>);

describe('HttpCommandTransport: пауза', () => {
  test('после тайм-аута вызовы не отправляются; в журнале одна строка', async () => {
    clock();
    const net = network(silent());
    const { send, logs } = client({ pauseMs: PAUSE });

    const results = [await send(), await send(), await send()];

    expect(net).toHaveBeenCalledTimes(1);
    expect(results).toEqual([unavailable(), unavailable(), unavailable()]);
    expect(metas(logs)).toEqual([
      { message: 'срок', name: 'TimeoutError', pauseMs: PAUSE },
    ]);
  });

  test.each<[string, () => Response | Error]>([
    ['Ok', reply],
    [
      'отказ операции',
      () =>
        Response.json(
          { ok: false, error: { code: 'NOTE_NOT_FOUND', kind: 'not_found' } },
          { status: 404 },
        ),
    ],
    [
      'SERVER_INTERNAL сервиса',
      () =>
        Response.json(
          { ok: false, error: { code: 'SERVER_INTERNAL', kind: 'internal' } },
          { status: 500 },
        ),
    ],
    ['502 с HTML', () => new Response('<html>', { status: 502 })],
    ['307', () => new Response(null, { status: 307 })],
    ['ECONNREFUSED', refused],
  ])('проба снимает паузу: %s', async (_name, outcome) => {
    const time = clock();
    const net = network(silent(), outcome());
    const { send } = client({ pauseMs: PAUSE });

    await send();
    time.now += PAUSE;
    await send();
    await send();

    expect(net).toHaveBeenCalledTimes(3);
  });

  test('быстрый отказ паузы не ставит', async () => {
    clock();
    const net = network(refused());
    const { send, logs } = client({ pauseMs: PAUSE });

    expect(await send()).toEqual(unavailable());
    await send();

    expect(net).toHaveBeenCalledTimes(2);
    expect(metas(logs)[0]).not.toHaveProperty('pauseMs');
  });

  test('пауза в 1 мс; срок по умолчанию 3000, и пробу без ответа ждут столько же', async () => {
    const time = clock();
    const net = network(silent());
    const limit = spyOn(AbortSignal, 'timeout');
    spies.push(limit);
    const { send } = client({ pauseMs: 1 });
    await send();
    expect(limit).toHaveBeenCalledWith(3000);
    time.now += 1;
    net.mockImplementation(
      (() => new Promise(() => {})) as unknown as typeof fetch,
    );

    void send();
    time.now += 2999;
    expect(await send()).toEqual(unavailable());
    expect(net).toHaveBeenCalledTimes(2);
    time.now += 1;
    void send();

    expect(net).toHaveBeenCalledTimes(3);
  });

  test('опоздавший тайм-аут вызова, начатого до ответа, паузы не ставит', async () => {
    clock();
    const asked: PromiseWithResolvers<Response>[] = [];
    const net = spyOn(globalThis, 'fetch').mockImplementation((() => {
      const answer = Promise.withResolvers<Response>();
      asked.push(answer);
      return answer.promise;
    }) as unknown as typeof fetch);
    spies.push(net);
    const { send, logs } = client({ pauseMs: PAUSE });

    const late = send();
    const fresh = send();
    asked[1]?.resolve(reply());
    await fresh;
    asked[0]?.reject(silent());
    await late;
    void send();

    expect(net).toHaveBeenCalledTimes(3);
    expect(metas(logs)[0]).not.toHaveProperty('pauseMs');
  });

  test('пауза общая на модули, service — модуль вызова', async () => {
    clock();
    const net = network(silent());
    const { send } = client({ pauseMs: PAUSE });

    await send();

    expect(await send('other')).toEqual(unavailable('other'));
    expect(net).toHaveBeenCalledTimes(1);
  });

  test('pauseMs не задан: вызов после тайм-аута уходит', async () => {
    clock();
    const net = network(silent());
    const { send, logs } = client({});

    await send();

    expect(await send()).toEqual(value);
    expect(net).toHaveBeenCalledTimes(2);
    expect(metas(logs)[0]).not.toHaveProperty('pauseMs');
  });

  test('негодная команда после паузы бросает и пробу не занимает', async () => {
    const time = clock();
    const net = network(silent());
    const { transport, send } = client({ pauseMs: PAUSE });
    await send();
    time.now += PAUSE;

    const bad = { uc: 'readNote', input: { text: 1n } };

    await expect(
      transport.send('notebook', bad, guest, trace),
    ).rejects.toThrow();
    expect(await send()).toEqual(value);
    expect(net).toHaveBeenCalledTimes(2);
  });

  test('команда в паузе отклонена, повтор тем же requestId исполняется один раз', async () => {
    const time = clock();
    const seen = { text: 'b', caller: 1, trace: 1, calls: 1 };
    const net = network(silent(), Response.json({ ok: true, value: seen }));
    const { context, transport, send } = client({ pauseMs: PAUSE });
    const api = new ApiApp(context.app, [
      {
        def: NotebookRemoteDef,
        create: (deps) =>
          remoteModule(
            NotebookRemoteDef,
            new ModuleApi(NotebookRemoteDef, transport, context.app.logger),
            deps,
          ),
      },
    ]);
    const write = () =>
      api.dispatch(
        NotebookRemoteDef,
        WriteNoteUcDef.command({ text: 'b' }),
        new UserCaller({ uuid: 'u' }),
        trace,
      );
    await send();

    expect(await write()).toMatchObject(unavailable());
    expect(await write()).toMatchObject(unavailable());
    expect(net).toHaveBeenCalledTimes(1);
    time.now += PAUSE;

    expect(await write()).toMatchObject({ ok: true, value: seen });
    expect(await write()).toMatchObject({ ok: true, value: seen });
    expect(net).toHaveBeenCalledTimes(2);
  });

  test('живой сервер: в паузе до него не доходит, после — Ok', async () => {
    let requests = 0;
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => {
        requests += 1;
        return reply();
      },
    });
    servers.push(server);
    const time = clock();
    const { send } = client({
      url: `http://127.0.0.1:${server.port}`,
      pauseMs: PAUSE,
    });
    const expired = spyOn(AbortSignal, 'timeout').mockImplementation(() =>
      AbortSignal.abort(silent()),
    );
    spies.push(expired);

    expect(await send()).toEqual(unavailable());
    expired.mockRestore();
    expect(await send()).toEqual(unavailable());
    expect(requests).toBe(0);
    time.now += PAUSE;

    expect(await send()).toEqual(value);
    expect(requests).toBe(1);
  });
});
