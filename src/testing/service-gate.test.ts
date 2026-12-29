import { afterEach, describe, expect, test } from 'bun:test';
import { ApiApp } from '#core/app/index';
import { CommandEndpoint } from '#core/app/remote/command-endpoint';
import { HttpCommandTransport } from '#core/app/remote/http-command-transport';
import {
  createNotebookModule,
  NotebookModuleDef,
  NotebookRemoteDef,
  ReadNoteUcDef,
  WriteNoteUcDef,
} from '#core/app/remote/notebook.test-kit';
import { UserCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import { testAppContext } from './app-context';
import { ServiceGate } from './service-gate';
import { testUuid } from './test-uuid';

const OLGA = testUuid('olga');
const ALIYA = testUuid('aliya');

const servers: { stop(force?: boolean): Promise<void> }[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true);
});

function serve(handle: (request: Request) => Response | Promise<Response>) {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: handle });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}` };
}

/** Учебный сервис: вход команд и тексты, которые он исполнил. */
function notebook() {
  const context = testAppContext();
  const api = new ApiApp(context.app, [
    { def: NotebookModuleDef, create: createNotebookModule },
  ]);
  const done: string[] = [];
  const endpoint = new CommandEndpoint(
    {
      dispatchByName: async (module, command, caller, trace) => {
        const result = await api.dispatchByName(module, command, caller, trace);
        done.push(`${command.uc}:${(command.input as { text: string }).text}`);
        return result;
      },
    },
    [NotebookRemoteDef],
    context.app.logger,
  );
  return { handle: endpoint.handle, done };
}

/** Клиент приложения к адресу: чтение, запись и их исход словом. */
function client(url: string, timeoutMs = 2000, who = OLGA) {
  const { app } = testAppContext();
  const transport = new HttpCommandTransport({
    url,
    app: 'school',
    logger: app.logger,
    timeoutMs,
  });
  const caller = new UserCaller({ uuid: who });
  const outcome = async (
    command: Parameters<typeof transport.send>[1],
  ): Promise<string> => {
    const trace = Trace.fromRequest({ requestId: crypto.randomUUID() });
    const res = await transport.send('notebook', command, caller, trace);
    return res.ok ? 'ok' : res.error.code;
  };
  return {
    read: (text: string) => outcome(ReadNoteUcDef.command({ text })),
    write: (text: string) => outcome(WriteNoteUcDef.command({ text })),
  };
}

function world(timeoutMs?: number) {
  const service = notebook();
  const gate = new ServiceGate(service.handle);
  const { url } = serve(gate.handle);
  return { gate, url, done: service.done, ...client(url, timeoutMs) };
}

const DOWN = 'SERVICE_UNAVAILABLE';

describe('ServiceGate', () => {
  test('без сбоя всё проходит; пришедшие — в received', async () => {
    const { gate, read, write, done } = world();
    expect(await write('a')).toBe('ok');
    expect(await read('b')).toBe('ok');
    expect(done).toEqual(['writeNote:a', 'readNote:b']);
    expect(gate.received).toMatchObject([
      { module: 'notebook', uc: 'writeNote', input: { text: 'a' } },
      { module: 'notebook', uc: 'readNote', input: { text: 'b' } },
    ]);
    expect(gate.received[0]?.caller.toJSON()).toEqual({
      kind: 'user',
      user: { uuid: OLGA },
    });
  });

  test('refused: сервис не исполнил; прочее проходит; снятый сбой больше не действует', async () => {
    const { gate, read, write, done } = world();
    const restore = gate.break('writeNote', 'refused');
    expect(await write('a')).toBe(DOWN);
    expect(await read('b')).toBe('ok');
    expect(done).toEqual(['readNote:b']);
    restore();
    expect(await write('a')).toBe('ok');
    expect(done).toEqual(['readNote:b', 'writeNote:a']);
  });

  test('lost: сервис исполнил ровно один раз, клиент получил отказ', async () => {
    const { gate, write, done } = world();
    gate.break('writeNote', 'lost');
    expect(await write('a')).toBe(DOWN);
    expect(done).toEqual(['writeNote:a']);
    expect(gate.received).toHaveLength(1);
  });

  test('silent: отказ — по сроку клиента, сервис не исполнил', async () => {
    const { gate, read, write, done } = world(80);
    gate.break('readNote', 'silent');
    const from = performance.now();
    expect(await read('a')).toBe(DOWN);
    expect(performance.now() - from).toBeGreaterThanOrEqual(75);
    expect(await write('b')).toBe('ok');
    expect(done).toEqual(['writeNote:b']);
  });

  test('silent: снятие отпускает молчащий вызов отказом, не исполняя', async () => {
    const { gate, read, done } = world();
    const restore = gate.break('readNote', 'silent');
    const waiting = read('a');
    while (gate.received.length === 0) await Bun.sleep(1);
    const from = performance.now();
    restore();
    expect(await waiting).toBe(DOWN);
    // Раньше срока клиента (2 с): отпустило снятие, а не срок.
    expect(performance.now() - from).toBeLessThan(1000);
    expect(done).toEqual([]);
  });

  test('silent: вызов, брошенный клиентом, дверь не держит', async () => {
    const gate = new ServiceGate(notebook().handle);
    gate.break('readNote', 'silent');
    const ended = Promise.withResolvers<void>();
    const { url } = serve(async (request) => {
      const response = await gate.handle(request);
      ended.resolve();
      return response;
    });
    expect(await client(url, 50).read('a')).toBe(DOWN);
    await ended.promise;
  });

  test('условие: по человеку и по номеру обращения', async () => {
    const { gate, url, read, done } = world();
    gate.break(
      (c) => c.caller.toJSON().kind === 'user' && uuidOf(c) === ALIYA,
      'refused',
    );
    expect(await client(url, 2000, ALIYA).read('a')).toBe(DOWN);
    expect(await read('b')).toBe('ok');

    let n = 0;
    gate.break((c) => c.uc === 'writeNote' && ++n === 2, 'lost');
    const { write } = client(url);
    expect(await write('1')).toBe('ok');
    expect(await write('2')).toBe(DOWN);
    expect(await write('3')).toBe('ok');
    expect(done.filter((d) => d.startsWith('writeNote'))).toEqual([
      'writeNote:1',
      'writeNote:2',
      'writeNote:3',
    ]);
  });

  test('совпало несколько — действует заданный последним; снимается каждый свой', async () => {
    const { gate, read, write, done } = world();
    const alive = gate.break(() => true, 'refused');
    gate.break('writeNote', 'lost');
    expect(await write('a')).toBe(DOWN);
    expect(await read('b')).toBe(DOWN);
    expect(done).toEqual(['writeNote:a']);
    alive();
    expect(await read('b')).toBe('ok');
    expect(await write('c')).toBe(DOWN);
    expect(done).toEqual(['writeNote:a', 'readNote:b', 'writeNote:c']);
  });

  test('имя операции — целиком: начало имени не подходит', async () => {
    const { gate, write } = world();
    gate.break('write', 'refused');
    expect(await write('a')).toBe('ok');
  });

  test('функция: pass() дважды — команда пришла в сервис дважды', async () => {
    const { gate, write, done } = world();
    gate.break('writeNote', async (pass) => {
      await (await pass()).arrayBuffer();
      return pass();
    });
    expect(await write('a')).toBe('ok');
    expect(done).toEqual(['writeNote:a', 'writeNote:a']);
    expect(gate.received).toHaveLength(1);
  });

  test('тело больше предела — вход сервиса отказывает, дверь не виснет', async () => {
    const { gate, url } = world();
    const response = await fetch(`${url}/api/notebook`, {
      method: 'POST',
      headers: { 'dmg-app': 'school' },
      body: JSON.stringify({
        uc: 'writeNote',
        input: { text: 'x'.repeat(8 * 1024 * 1024) },
      }),
      signal: AbortSignal.timeout(3000),
    });
    expect(response.status).toBe(400);
    expect(gate.received).toEqual([]);
  });

  test('негодный dmg-caller — не команда: идёт как есть', async () => {
    const gate = new ServiceGate(
      async () => new Response('как есть', { status: 418 }),
    );
    gate.break(() => true, 'refused');
    const request = new Request('http://service/api/notebook', {
      method: 'POST',
      headers: { 'dmg-caller': '%7Bnot-json' },
      body: JSON.stringify({ uc: 'writeNote', input: {} }),
    });
    expect((await gate.handle(request)).status).toBe(418);
    expect(gate.received).toEqual([]);
  });

  test('функция: готовый ответ и удержание до знака теста', async () => {
    const { gate, read, write, done } = world();
    gate.break('readNote', async () =>
      Response.json({ ok: true, value: { text: 'готовый' } }),
    );
    expect(await read('a')).toBe('ok');
    expect(done).toEqual([]);

    const { promise, resolve } = Promise.withResolvers<void>();
    gate.break('writeNote', async (pass) => {
      const answer = await pass();
      await promise;
      return answer;
    });
    let settled = false;
    const held = write('b').finally(() => {
      settled = true;
    });
    while (done.length === 0) await Bun.sleep(1);
    expect(settled).toBe(false);
    resolve();
    expect(await held).toBe('ok');
  });

  test('не команда идёт как есть и в received не попадает', async () => {
    const seen: string[] = [];
    const gate = new ServiceGate(async (request) => {
      seen.push(`${request.method} ${await request.text()}`);
      return new Response('как есть', { status: 418 });
    });
    gate.break(() => true, 'refused');
    const at = 'http://service/';
    for (const request of [
      new Request(`${at}health`),
      new Request(`${at}events`, { method: 'POST', body: '{}' }),
      new Request(`${at}api/notebook`, { method: 'POST', body: 'не json' }),
    ]) {
      expect((await gate.handle(request)).status).toBe(418);
    }
    expect(seen).toEqual(['GET ', 'POST {}', 'POST не json']);
    expect(gate.received).toEqual([]);
  });

  test('прокси: дверь перед сервисом по адресу — тело, заголовки и отказ те же', async () => {
    const service = notebook();
    const { url: target } = serve(service.handle);
    const gate = new ServiceGate((request) =>
      fetch(new URL(new URL(request.url).pathname, target), request),
    );
    const { read, write } = client(serve(gate.handle).url);
    expect(await write('a')).toBe('ok');
    expect(await read('none')).toBe('NOTE_NOT_FOUND');
    gate.break('writeNote', 'lost');
    expect(await write('b')).toBe(DOWN);
    expect(service.done).toEqual([
      'writeNote:a',
      'readNote:none',
      'writeNote:b',
    ]);
  });
});

const uuidOf = (call: { caller: { toJSON(): unknown } }): unknown =>
  (call.caller.toJSON() as { user: { uuid: string } }).user.uuid;
