import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  GuestCaller,
  type Identified,
  UserCaller,
} from '#core/kernel/caller/caller';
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

const SERVICE = `${import.meta.dir}/notebook.service.test-kit.ts`;

const started: { kill(): void }[] = [];
afterAll(() => {
  for (const process of started) process.kill();
});

/** Сервис вторым процессом; порт — первая строка его stdout. */
async function start(port = 0) {
  const service = Bun.spawn(['bun', SERVICE, String(port)], {
    stdin: 'pipe',
    stdout: 'pipe',
  });
  started.push(service);
  const { value } = await service.stdout.getReader().read();
  return { service, port: Number(new TextDecoder().decode(value)) };
}

/** Приложение с внешним модулем `notebook` на порту сервиса. */
function application(port: number, timeoutMs?: number) {
  const { app } = testAppContext();
  const client = new ModuleApi(
    NotebookRemoteDef,
    new HttpCommandTransport<Identified>({
      url: `http://127.0.0.1:${port}`,
      app: 'школа',
      logger: app.logger,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }),
    app.logger,
  );
  return new ApiApp<Identified>(app, [
    {
      def: NotebookRemoteDef,
      create: (deps) => remoteModule(NotebookRemoteDef, client, deps),
    },
  ]);
}

const user = new UserCaller({ uuid: 'u' });
const guest = new GuestCaller();
const request = (requestId: string = crypto.randomUUID()) =>
  Trace.fromRequest({
    requestId,
    channel: { name: 'telegram', visitorId: 'гость-7' },
  });
const read = (api: ApiApp<Identified>, text = 'a', trace = request()) =>
  api.dispatch(
    NotebookRemoteDef,
    ReadNoteUcDef.command({ text }),
    guest,
    trace,
  );
const write = (api: ApiApp<Identified>, text: string, trace: Trace) =>
  api.dispatch(
    NotebookRemoteDef,
    WriteNoteUcDef.command({ text }),
    user,
    trace,
  );

describe('внешний модуль на двух процессах', () => {
  let port = 0;
  beforeAll(async () => {
    port = (await start()).port;
  });

  test('человек: ответ и след у сервиса; отказ — с текстом из Def', async () => {
    const api = application(port);

    const res = await write(api, 'привет', request('r-21'));
    const refusal = await read(api, 'none');

    expect(res).toMatchObject({
      ok: true,
      value: {
        text: 'привет',
        caller: { kind: 'user', user: { uuid: 'u' } },
        trace: {
          cause: { kind: 'request', requestId: 'r-21' },
          channel: { name: 'школа', visitorId: 'telegram:гость-7' },
        },
      },
    });
    expect(refusal).toMatchObject({
      ok: false,
      error: { code: 'NOTE_NOT_FOUND', label: 'Нет заметки' },
    });
  });

  test('потерянный ответ: повтор тем же requestId не исполняет команду дважды', async () => {
    const api = application(port);
    const hasty = application(port, 100);
    const callOf = async () => {
      const res = await read(api);
      return res.ok ? res.value.calls : Number.NaN;
    };
    const before = await callOf();
    const trace = request();

    const lost = await write(hasty, 'slow', trace);
    const early = await write(api, 'slow', trace);
    await Bun.sleep(600);
    const late = await write(api, 'slow', trace);

    expect(lost).toMatchObject({
      error: { code: 'SERVICE_UNAVAILABLE', payload: { service: 'notebook' } },
    });
    expect(early).toMatchObject({
      error: { code: 'REQUEST_CONFLICT', payload: { reason: 'in_progress' } },
    });
    expect(late).toMatchObject({ ok: true, value: { calls: before + 1 } });
    expect(await callOf()).toBe(before + 2);
  });

  test('сервис убит и поднят на том же порту — тот же клиент снова отвечает', async () => {
    const first = await start();
    const api = application(first.port);
    expect((await read(api)).ok).toBe(true);

    first.service.kill('SIGKILL');
    await first.service.exited;
    expect(await read(api)).toMatchObject({
      error: { code: 'SERVICE_UNAVAILABLE' },
    });

    await start(first.port);
    expect((await read(api)).ok).toBe(true);
  });

  test('stdin закрыт — процесс сервиса выходит сам', async () => {
    const { service } = await start();

    await service.stdin.end();

    expect(await service.exited).toBe(0);
  });
});
