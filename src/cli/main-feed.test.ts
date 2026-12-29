import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import type { FeedBatch, FeedCursor, FeedPage } from '../app/feed/feed.types';
import { HttpFeed } from '../app/feed/http-feed';

// `dmg-core feed` процессом: сигналы, убийство посреди потока, коды и stderr.
const MAIN = join(import.meta.dir, 'main.ts');
const PATIENT = join(import.meta.dir, 'main-feed.process.test-kit.ts');

/** Запись на занятый диск бывает дольше срока клиента, 3 с. */
const PATIENT_MS = 25_000;

const batch = (n: number): FeedBatch => ({
  run: 'run-1',
  events: [
    {
      from: 'магазин',
      envelope: {
        name: 'todo.task.created',
        payload: {},
        eventId: testUuid(n),
        occurredAt: Date.now(),
        aggregateId: testUuid(1),
        cause: { kind: 'request', requestId: `r-${n}` },
        correlationId: `c-${n}`,
      },
      to: 'all',
    },
  ],
});

/** Всё, что шина отдаёт читателю о издателе. */
async function stored(url: string): Promise<string[]> {
  const feed = new HttpFeed({ url }, PATIENT_MS).from('магазин');
  const found: string[] = [];
  let after: FeedCursor | null = null;
  for (;;) {
    const page: FeedPage = await feed.read('школа', after);
    if (page.kind !== 'page' || page.events.length === 0) return found;
    for (const { envelope } of page.events) {
      found.push((envelope as { eventId: string }).eventId);
    }
    after = page.next;
  }
}

describe('dmg-core feed процессом', () => {
  const dir = useTempDir('main-feed-');
  const started: Bun.Subprocess[] = [];
  afterEach(async () => {
    for (const proc of started.splice(0)) {
      proc.kill('SIGKILL');
      await proc.exited;
    }
  });

  function spawn(...args: string[]) {
    const proc = Bun.spawn(
      ['bun', '--preload', PATIENT, MAIN, 'feed', ...args],
      {
        cwd: dir().path,
        stdout: 'pipe',
        stderr: 'pipe',
      },
    );
    started.push(proc);
    return proc;
  }

  /** Поднятая шина: адрес — из первой строки лога. */
  async function bus() {
    mkdirSync(dir().file('bus'), { recursive: true });
    const proc = spawn('--data', 'bus', '--port', '0');
    let log = '';
    const decoder = new TextDecoder();
    for await (const chunk of proc.stdout.values({ preventCancel: true })) {
      log += decoder.decode(chunk, { stream: true });
      const url = /Шина слушает (http:\/\/127\.0\.0\.1:\d+) /.exec(log)?.[1];
      if (url) return { proc, url };
    }
    throw new Error(await new Response(proc.stderr).text());
  }

  /**
   * Запрос, не трогающий файл: отвечен — запросы, посланные раньше по открытому
   * соединению, приняты. Соединение без байтов — ещё нет.
   */
  const ping = async (url: string) => {
    await (await fetch(`${url}/ping`, { keepalive: false })).text();
  };

  /** Шина перестала принимать — сигнал дошёл. */
  async function deaf(url: string): Promise<void> {
    for (;;) {
      try {
        await ping(url);
      } catch {
        return;
      }
      await Bun.sleep(5);
    }
  }

  test.each(['SIGTERM', 'SIGINT', 'SIGHUP'] as const)(
    '%s: партия, принятая до сигнала, отвечена и записана, код 0',
    async (signal) => {
      const { proc, url } = await bus();
      const path = dir().file('bus', 'feed.db');
      // Сокетом, а не HttpFeed: послано до ping — значит, шина уже приняла.
      const closed = Promise.withResolvers<void>();
      let answer = '';
      const socket = await Bun.connect({
        hostname: '127.0.0.1',
        port: Number(new URL(url).port),
        socket: {
          data: (_, chunk) => {
            answer += chunk.toString();
          },
          close: () => closed.resolve(),
        },
      });
      const body = JSON.stringify(batch(10));
      socket.write(
        `POST /events HTTP/1.1\r\nhost: x\r\ndmg-app: ${encodeURIComponent('магазин')}\r\nconnection: close\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body.slice(0, 10)}`,
      );
      await ping(url);
      proc.kill(signal);
      await deaf(url);
      // Конец тела — уже после сигнала: запрос заведомо идёт.
      socket.write(body.slice(10));
      await closed.promise;
      expect(answer).toStartWith('HTTP/1.1 200 ');
      expect(answer).toEndWith('{"refused":[]}');
      expect(await proc.exited).toBe(0);
      const file = new Database(path);
      expect(file.query('SELECT count(*) AS n FROM events').get()).toEqual({
        n: 1,
      });
      file.close();
    },
  );

  test('второй сигнал — обычная смерть процесса', async () => {
    const { proc, url } = await bus();
    const socket = await Bun.connect({
      hostname: '127.0.0.1',
      port: Number(new URL(url).port),
      socket: { data() {} },
    });
    socket.write(
      'POST /events HTTP/1.1\r\nhost: x\r\ndmg-app: x\r\ncontent-length: 100\r\n\r\n{"r',
    );
    await ping(url);
    proc.kill('SIGTERM');
    await deaf(url);
    // Первый сигнал ждёт запрос, срок растянут. Проглоти шина второй — вышла бы
    // не по сигналу, когда сервер сам оборвёт соединение, секунд через 12.
    proc.kill('SIGTERM');
    await proc.exited;
    expect(proc.signalCode).toBe('SIGTERM');
    socket.end();
  });

  test('SIGKILL под потоком партий: подтверждённое на месте, повтор без дублей', async () => {
    const first = await bus();
    const feed = new HttpFeed({ url: first.url }, PATIENT_MS);
    const total = 12;
    const confirmed: string[] = [];
    let killed = false;
    for (let n = 1; n <= total; n++) {
      const sent = feed.send('магазин', batch(n + 10));
      // Убиваем, не дождавшись ответа: партия в пути.
      if (n === 6) {
        first.proc.kill('SIGKILL');
        killed = true;
      }
      try {
        await sent;
        confirmed.push(testUuid(n + 10));
      } catch {
        expect(killed).toBe(true);
        break;
      }
    }
    await first.proc.exited;
    expect(confirmed.length).toBeGreaterThanOrEqual(5);

    const { url } = await bus();
    const again = new HttpFeed({ url }, PATIENT_MS);
    await again.send('магазин', { run: 'run-1', events: [] });
    expect((await stored(url)).slice(0, confirmed.length)).toEqual(confirmed);
    const all = Array.from({ length: total }, (_, i) => i + 11);
    for (const n of all) await again.send('магазин', batch(n));
    expect(await stored(url)).toEqual(all.map((n) => testUuid(n)));
  }, 60_000);

  test('вторая шина на том же каталоге — код 1 и текст, первая работает', async () => {
    const { url } = await bus();
    const second = spawn('--data', 'bus', '--port', '0');
    expect(await second.exited).toBe(1);
    expect(await new Response(second.stderr).text()).toBe(
      'feed: журнал в bus держит другая шина — останови её или назови другой каталог\n',
    );
    expect(await new Response(second.stdout).text()).toBe('');
    expect((await fetch(`${url}/health`)).status).toBe(200);
  });

  test('ошибка аргумента — код 1, stderr без стека', async () => {
    const proc = spawn('--data', 'bus', '--port', 'x');
    expect(await proc.exited).toBe(1);
    expect(await new Response(proc.stderr).text()).toBe(
      'feed: --port — число от 0 до 65535, а не «x»\n',
    );
  });

  test('команда названа в справке', () => {
    const proc = Bun.spawnSync(['bun', MAIN], { cwd: dir().path });
    expect(proc.stderr.toString()).toContain(
      'dmg-core feed --data <каталог> --port <порт> [--apps <адрес>]',
    );
  });
});
