import { describe, expect, test } from 'bun:test';
import type { Identified } from '#core/kernel/caller/caller';
import { ERROR_KINDS, type ErrorKind } from '#core/kernel/errors/error';
import { ErrorDef } from '#core/kernel/errors/error-def';
import { ok } from '#core/kernel/result/result';
import { testAppContext } from '#core/testing/app-context';
import type { ApiApp } from '../api-app/api-app';
import { CommandEndpoint, type EndpointApi } from './command-endpoint';
import {
  NotebookModuleDef,
  NotebookRemoteDef,
  NoteErrors,
} from './notebook.test-kit';

const HEADERS = {
  'dmg-caller': { kind: 'user', user: { uuid: 'u', roles: ['ADMIN'] } },
  'dmg-trace': {
    cause: { kind: 'request', requestId: 'r' },
    correlationId: 'r',
  },
};

const APP = 'школа';
const NAMED = { 'dmg-app': encodeURIComponent(APP) };

/** Заголовки клиента пакета: имя приложения, вызывающий и след. */
const headers = (
  json: Record<string, unknown> = HEADERS,
): Record<string, string> => ({
  ...NAMED,
  ...Object.fromEntries(
    Object.entries(json).map(([name, value]) => [
      name,
      encodeURIComponent(JSON.stringify(value)),
    ]),
  ),
});

const COMMAND = JSON.stringify({ uc: 'readNote', input: { text: 'a' } });

/** Вход с клиентом-заглушкой; `calls` — что дошло до `api`. */
function endpoint(answer: EndpointApi['dispatchByName'] = async () => ok(1)) {
  const calls: unknown[] = [];
  const { app, logs } = testAppContext();
  const api: EndpointApi = {
    dispatchByName: (module, command, caller, trace) => {
      calls.push([module, command, caller.toJSON(), trace.toJSON()]);
      return answer(module, command, caller, trace);
    },
  };
  const { handle } = new CommandEndpoint(api, [NotebookRemoteDef], app.logger);
  return { handle, calls, logs };
}

const post = (
  path = '/api/notebook',
  body: string = COMMAND,
  init: RequestInit = {},
) =>
  new Request(`http://service${path}`, {
    method: 'POST',
    headers: headers(),
    body,
    ...init,
  });

describe('CommandEndpoint', () => {
  test('команда доходит до api; от субъекта — только uuid', async () => {
    const { handle, calls, logs } = endpoint();

    const response = await handle(post());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, value: 1 });
    expect(calls).toEqual([
      [
        'notebook',
        { uc: 'readNote', input: { text: 'a' } },
        { kind: 'user', user: { uuid: 'u' } },
        { ...HEADERS['dmg-trace'], channel: { name: APP } },
      ],
    ]);
    expect(logs).toEqual([]);
  });

  test('тело ровно в предел принимается', async () => {
    const { handle, calls } = endpoint();
    const bytes = 4 * 1024 * 1024;

    const response = await handle(post('/api/notebook', COMMAND.padEnd(bytes)));

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
  });

  test('буква на стыке кусков тела не портится', async () => {
    const { handle, calls } = endpoint();
    const bytes = new TextEncoder().encode(
      JSON.stringify({ uc: 'readNote', input: { text: 'ы' } }),
    );
    // Первый кусок кончается посреди двухбайтной буквы.
    const cut = bytes.indexOf(0xd1) + 1;
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, cut));
        controller.enqueue(bytes.slice(cut));
        controller.close();
      },
    });

    await handle(
      new Request('http://service/api/notebook', {
        method: 'POST',
        headers: headers(),
        body,
      }),
    );

    expect(calls[0]).toHaveProperty('1.input.text', 'ы');
  });

  test('Host негоден — операция исполнена', async () => {
    const { handle, calls } = endpoint();
    const request = post('/api/notebook');
    // Так Bun отдаёт запрос без `Host` или с пробелом в нём.
    Object.defineProperty(request, 'url', { value: '/api/notebook' });

    expect((await handle(request)).status).toBe(200);
    expect(calls).toHaveLength(1);
  });

  test.each(['/', '/api', '/api/', '/api/notebook/x', '/x/api/notebook'])(
    'путь %s — 404 текстом',
    async (path) => {
      const { handle, calls } = endpoint();

      const response = await handle(post(path));

      expect(response.status).toBe(404);
      expect(await response.text()).toBe('нет такого адреса');
      expect(calls).toEqual([]);
    },
  );

  test.each(['GET', 'OPTIONS', 'PUT'])('%s — 405 с allow', async (method) => {
    const { handle, calls } = endpoint();

    const response = await handle(
      new Request('http://service/api/notebook', { method }),
    );

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
    expect(await response.text()).toBe('только POST');
    expect(calls).toEqual([]);
  });

  test.each<[string, string, Request]>([
    ['не JSON', 'не JSON', post('/api/notebook', '{')],
    [
      'тело больше предела',
      'тело больше предела',
      post('/api/notebook', 'x'.repeat(4 * 1024 * 1024 + 1)),
    ],
    [
      'нет заголовков',
      'нет или неверны заголовки',
      post('/api/notebook', COMMAND, { headers: NAMED }),
    ],
    [
      'неверный вызывающий',
      'нет или неверны заголовки',
      post('/api/notebook', COMMAND, {
        headers: headers({ ...HEADERS, 'dmg-caller': { kind: 'root' } }),
      }),
    ],
    [
      'субъект без uuid',
      'нет или неверны заголовки',
      post('/api/notebook', COMMAND, {
        headers: headers({
          ...HEADERS,
          'dmg-caller': { kind: 'user', user: {} },
        }),
      }),
    ],
    [
      'неверный след',
      'нет или неверны заголовки',
      post('/api/notebook', COMMAND, {
        headers: headers({ ...HEADERS, 'dmg-trace': {} }),
      }),
    ],
    ['не команда', 'не команда', post('/api/notebook', '"SECRET"')],
  ])('400 и warn: %s', async (_name, reason, request) => {
    const { handle, calls, logs } = endpoint();

    const response = await handle(request);

    expect(response.status).toBe(400);
    expect(calls).toEqual([]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ level: 'warn', source: 'api.notebook' });
    expect(logs[0]?.message).toBe(`Запрос отклонён: ${reason}`);
    expect(await response.text()).toBe(reason);
    expect(JSON.stringify(logs)).not.toContain('SECRET');
  });

  test.each([
    ['billing', 'readNote'],
    ['notebook', 'wipe'],
  ])(
    'вне договора: %s.%s — OPERATION_NOT_FOUND без api',
    async (module, uc) => {
      const { handle, calls } = endpoint();

      const response = await handle(
        post(`/api/${module}`, JSON.stringify({ uc, input: {} })),
      );

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        ok: false,
        error: {
          code: 'OPERATION_NOT_FOUND',
          kind: 'not_found',
          payload: { module, uc },
        },
      });
      expect(calls).toEqual([]);
    },
  );

  const statuses: Record<ErrorKind, number> = {
    validation: 422,
    unauthorized: 401,
    access: 403,
    not_found: 404,
    conflict: 409,
    internal: 500,
  };

  test.each(ERROR_KINDS)('отказ %s — свой статус', async (kind) => {
    const { E } = ErrorDef.define('', {
      E: { kind, label: 'Отказ', description: 'Отказ.' },
    });
    const { handle } = endpoint(async () => E.err());

    const response = await handle(post());

    expect(response.status).toBe(statuses[kind]);
    expect(await response.json()).toEqual({
      ok: false,
      error: { code: 'E', kind },
    });
  });

  test('отказ уходит без label и description', async () => {
    const { handle } = endpoint(async () => NoteErrors.NOT_FOUND.err());

    const text = await (await handle(post())).text();

    expect(text).not.toContain('label');
    expect(text).not.toContain('description');
  });

  test('api бросил — 500 SERVER_INTERNAL и error', async () => {
    const { handle, logs } = endpoint(async () => {
      throw new Error('сбой');
    });

    const response = await handle(post());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      ok: false,
      error: { code: 'SERVER_INTERNAL', kind: 'internal' },
    });
    expect(logs.map((l) => l.level)).toEqual(['error']);
  });

  test('внутренний Def вместо договора — отказ сборки', () => {
    const { app } = testAppContext();
    const api: EndpointApi = { dispatchByName: async () => ok(1) };

    expect(
      () =>
        new CommandEndpoint(
          api,
          [NotebookRemoteDef, NotebookModuleDef],
          app.logger,
        ),
    ).toThrow(
      'CommandEndpoint: модуль notebook — не внешний контракт: нужен external: true',
    );
  });

  test('приложение с субъектом богаче uuid не подходит по типу', () => {
    type Rich = Identified & { readonly roles: readonly string[] };
    const { logger } = testAppContext().app;
    const wrong = (api: ApiApp<Rich>) =>
      // @ts-expect-error сервису едет только uuid: ролей у субъекта нет
      new CommandEndpoint(api, [], logger);
    const right = (api: ApiApp<Identified>) =>
      new CommandEndpoint(api, [], logger);
    expect([wrong, right]).toHaveLength(2);
  });
});
