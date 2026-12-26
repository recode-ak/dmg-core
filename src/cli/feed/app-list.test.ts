import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { MemoryLogger } from '#core/testing/memory-logger';
import type { LogRecord } from '#core/testing/memory-logger.types';
import { useTempDir } from '#core/testing/temp-dir';
import { systemClock } from '../../app/context';
import { decodeHeader } from '../../app/remote/command-wire';
import { AppList } from './app-list';

const apps = (...names: string[]) =>
  Response.json({
    ok: true,
    value: { apps: names.map((name) => ({ name, label: `о ${name}` })) },
  });

/** Поддельный сервис: чем отвечать — `answer`, спрошенное — `requests`. */
class Service {
  answer: () => Response | Promise<Response> = () => apps('школа');
  readonly requests: { path: string; headers: Headers; body: unknown }[] = [];
  private waiting: (() => void)[] = [];
  private readonly server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      this.requests.push({
        path: new URL(request.url).pathname,
        headers: request.headers,
        body: await request.json(),
      });
      for (const resolve of this.waiting.splice(0)) resolve();
      return this.answer();
    },
  });
  readonly url = `http://127.0.0.1:${this.server.port}`;

  /** Ещё `count` запросов; ответ предпоследнего к этому времени разобран. */
  async asked(count = 2): Promise<void> {
    for (let i = 0; i < count; i++) {
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
  }

  stop(): void {
    this.server.stop(true);
  }
}

/** Ответ, который придёт по команде. */
function held() {
  let release: (response: Response) => void = () => {};
  const response = new Promise<Response>((resolve) => {
    release = resolve;
  });
  return { response, release };
}

describe('AppList', () => {
  const dir = useTempDir('app-list-');
  const service = new Service();
  const lists: AppList[] = [];
  afterEach(() => {
    for (const list of lists.splice(0)) list.stop();
    service.answer = () => apps('школа');
    service.requests.length = 0;
  });
  afterAll(() => service.stop());

  const copy = () => dir().file('apps.json');
  const open = (
    logger = new MemoryLogger(),
    { url = service.url, pause = 5 } = {},
  ) => {
    const list = new AppList(
      { url, copy: copy(), logger, clock: systemClock },
      pause,
    );
    lists.push(list);
    return list;
  };
  const saved = () => Bun.file(copy()).json();
  const said = (records: readonly LogRecord[]) =>
    records.map(({ level, source, message }) => [level, source, message]);

  test('вопрос — apps.listApps гостем от dmg-feed со своим следом', async () => {
    const list = open();
    await list.start();
    expect(list.has('школа')).toBe(true);
    expect(list.has('бот')).toBe(false);
    const [request] = service.requests;
    expect(request?.path).toBe('/api/apps');
    expect(request?.body).toEqual({ uc: 'listApps', input: {} });
    const header = (name: string) => request?.headers.get(name) ?? '';
    expect(header('dmg-app')).toBe('dmg-feed');
    expect(decodeHeader(header('dmg-caller'))).toEqual({ kind: 'guest' });
    expect(decodeHeader(header('dmg-trace'))).toMatchObject({
      cause: { kind: 'job', job: 'dmg-feed' },
      channel: { name: 'dmg-feed' },
    });
  });

  test('следующий вопрос — через 10 минут после ответа', async () => {
    const timer = spyOn(globalThis, 'setTimeout');
    try {
      const list = new AppList({
        url: service.url,
        copy: copy(),
        logger: new MemoryLogger(),
        clock: systemClock,
      });
      lists.push(list);
      await list.start();
      expect(timer.mock.calls.map(([, ms]) => ms)).toContain(600_000);
    } finally {
      timer.mockRestore();
    }
  });

  test('ответил, лёг, лежит, вернулся с новым списком: имена на месте, записей две', async () => {
    const logger = new MemoryLogger();
    const list = open(logger);
    await list.start();
    service.answer = () => new Response('упал', { status: 502 });
    await service.asked(4);
    expect(list.has('школа')).toBe(true);
    expect(await saved()).toEqual(['школа']);
    service.answer = () => apps('бот', 'школа');
    await service.asked();
    expect(list.has('бот')).toBe(true);
    expect(await saved()).toEqual(['бот', 'школа']);
    expect(said(logger.records)).toEqual([
      ['warn', 'feed', 'Список приложений не получен: не JSON'],
      ['info', 'feed', 'Список приложений снова получен'],
    ]);
  });

  test('копия пишется, только когда список изменился', async () => {
    const list = open();
    await list.start();
    await service.asked(1);
    expect(await saved()).toEqual(['школа']);
    rmSync(copy());
    await service.asked(3);
    expect(existsSync(copy())).toBe(false);
  });

  test('с копией start не ждёт ответа', async () => {
    writeFileSync(copy(), JSON.stringify(['касса']));
    const logger = new MemoryLogger();
    const answer = held();
    service.answer = () => answer.response;
    const list = open(logger, { pause: 60_000 });
    const asked = service.asked(1);
    await list.start();
    expect(list.has('касса')).toBe(true);
    // Ждавший ответа дождался бы срока и записал бы «не получен».
    expect(logger.records).toEqual([]);
    // Вопрос ушёл: иначе он пришёл бы уже в следующем тесте.
    await asked;
    answer.release(apps('школа'));
  });

  test('без копии start ждёт первый ответ', async () => {
    const answer = held();
    service.answer = () => answer.response;
    const list = open(new MemoryLogger(), { pause: 60_000 });
    const asked = service.asked(1);
    let started = false;
    const start = list.start().then(() => {
      started = true;
    });
    await asked;
    expect(started).toBe(false);
    answer.release(apps('школа'));
    await start;
    expect(list.has('школа')).toBe(true);
  });

  test('без копии и без связи: start отвечает, имён нет', async () => {
    const gone = Bun.serve({ port: 0, fetch: () => new Response() });
    const url = `http://127.0.0.1:${gone.port}`;
    await gone.stop(true);
    const logger = new MemoryLogger();
    const list = open(logger, { url });
    await list.start();
    expect(list.has('школа')).toBe(false);
    expect(said(logger.records)).toEqual([
      ['warn', 'feed', 'Список приложений не получен: нет ответа'],
    ]);
    // Чем кончилось — отказом соединения или сроком: в чём дело, скажет запись.
    expect(logger.records[0]?.meta).toMatchObject({
      url,
      message: expect.stringContaining('connect'),
    });
  });

  test.each([
    ['не JSON', 'касса'],
    ['не список имён', '{"apps":["касса"]}'],
    ['с пустым именем', '["касса",""]'],
  ])('копия %s — warn, как будто её нет', async (_, text) => {
    writeFileSync(copy(), text);
    const logger = new MemoryLogger();
    const list = open(logger, { pause: 60_000 });
    await list.start();
    expect(list.has('школа')).toBe(true);
    expect(list.has('касса')).toBe(false);
    expect(said(logger.records)).toEqual([
      ['warn', 'feed', 'Копия списка приложений не читается'],
    ]);
    expect(await saved()).toEqual(['школа']);
  });

  test('копия не пишется — warn, список в памяти новый', async () => {
    mkdirSync(copy());
    const logger = new MemoryLogger();
    const list = open(logger, { pause: 60_000 });
    await list.start();
    expect(list.has('школа')).toBe(true);
    expect(said(logger.records)).toEqual([
      ['warn', 'feed', 'Копия списка приложений не читается'],
      ['warn', 'feed', 'Копия списка приложений не записана'],
    ]);
    // Строкой: `Error` в JSON лога стал бы `{}`.
    expect(logger.records.at(-1)?.meta).toEqual({
      file: copy(),
      reason: expect.stringMatching(/^Error: /),
    });
  });

  test.each([
    [
      'Err',
      () =>
        Response.json({
          ok: false,
          error: { code: 'ACCESS_DENIED', kind: 'access' },
        }),
      'ошибка ACCESS_DENIED',
    ],
    [
      'без apps',
      () => Response.json({ ok: true, value: { list: [] } }),
      'ответ не по форме',
    ],
    ['с пустым именем', () => apps('бот', ''), 'ответ не по форме'],
    ['не JSON', () => new Response('<html>'), 'не JSON'],
  ])('ответ %s — прежний список и копия целы', async (_, bad, reason) => {
    const logger = new MemoryLogger();
    const list = open(logger);
    await list.start();
    service.answer = bad;
    await service.asked();
    expect(list.has('школа')).toBe(true);
    expect(list.has('бот')).toBe(false);
    expect(await saved()).toEqual(['школа']);
    expect(logger.records.map((r) => r.message)).toEqual([
      `Список приложений не получен: ${reason}`,
    ]);
  });

  test('после stop вопросов нет', async () => {
    const list = open();
    await list.start();
    await service.asked(1);
    list.stop();
    const before = service.requests.length;
    // Отсутствие вопроса событием не поймать: ждём десять пауз.
    await Bun.sleep(50);
    expect(service.requests.length).toBe(before);
  });

  test('stop посреди вопроса: ответ не берётся, следующего нет', async () => {
    writeFileSync(copy(), JSON.stringify(['касса']));
    const logger = new MemoryLogger();
    const answer = held();
    service.answer = () => answer.response;
    const list = open(logger);
    const asked = service.asked(1);
    await list.start();
    await asked;
    list.stop();
    answer.release(apps('школа'));
    await Bun.sleep(50);
    expect(list.has('школа')).toBe(false);
    expect(service.requests.length).toBe(1);
    expect(await saved()).toEqual(['касса']);
  });
});
