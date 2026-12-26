// Читатель на шине настоящими процессами: издатель убит посреди реакции,
// шина перезапущена. Часы шины и все сроки ускорены раз в десять.
import { describe, expect, test } from 'bun:test';
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { ok } from '#core/kernel/result/result';
import { MemoryLogger } from '#core/testing/memory-logger';
import { TempDir } from '#core/testing/temp-dir';
import { FeedEndpoint } from '../remote/feed-endpoint';
import { SqliteFeed } from '../sqlite/sqlite-feed';
import { EventStages } from './event-stages';
import type { Feed } from './feed.types';
import { FeedError } from './feed-error';
import { added, publisher, watched, world } from './feed-reader.test-kit';
import { HttpFeed } from './http-feed';
import { MemoryFeed } from './memory-feed';
import { PublisherLoop } from './publisher-loop';

const KIT = `${import.meta.dir}/feed-reader.bus.process.test-kit.ts`;

/** Срок случая — внутри него и ожидания. */
const WAIT_MS = 15_000;

const started = Date.now();
const fast = () => started + (Date.now() - started) * 10;

async function eventually(condition: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + WAIT_MS;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('условие не наступило');
    await Bun.sleep(10);
  }
}

async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const { port = 0 } = probe;
  await probe.stop(true);
  return port;
}

/** Шина в тесте, издатель процессом, читатель издателя — циклом. */
class Bench {
  private readonly temp = TempDir.create('feed-reader-bus-');
  private child: Bun.Subprocess<'pipe', 'pipe', 'inherit'> | undefined;
  private server: ReturnType<typeof Bun.serve> | undefined;
  private readonly halt = new AbortController();
  private reading: Promise<void> | undefined;
  private busPort = 0;
  private readonly port: Promise<number> = freePort();
  readonly w = world();
  readonly progress = watched(join(this.temp.path, 'board.json'));
  readonly board = publisher({ read: unused }, this.progress, {
    feed: undefined,
  });
  /** Шина, отвечающая сейчас. */
  feed: Feed = new MemoryFeed({ clock: fast });

  /** Шина в файле над тем же каталогом. */
  sqlite(): Feed {
    return new SqliteFeed({
      path: join(this.temp.path, 'feed.db'),
      clock: fast,
      logger: new MemoryLogger(),
    });
  }

  listen(feed: Feed = this.feed): void {
    this.feed = feed;
    const endpoint = new FeedEndpoint({ feed, logger: new MemoryLogger() });
    this.server = Bun.serve({
      hostname: '127.0.0.1',
      port: this.busPort,
      fetch: endpoint.handle,
    });
    this.busPort = this.server.port ?? 0;
  }

  async unplug(): Promise<void> {
    await this.server?.stop(true);
  }

  async up(): Promise<void> {
    if (this.halt.signal.aborted) return;
    this.child = Bun.spawn(
      [
        'bun',
        KIT,
        this.temp.path,
        `http://127.0.0.1:${this.busPort}`,
        String(await this.port),
      ],
      { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' },
    );
    await this.child.stdout.getReader().read();
  }

  async kill(signal: 'SIGKILL' | 'SIGTERM'): Promise<void> {
    this.child?.kill(signal);
    await this.child?.exited;
  }

  /** Убит и поднят через `ms`; подъём не ждётся. */
  async down(signal: 'SIGKILL' | 'SIGTERM', ms: number): Promise<void> {
    await this.kill(signal);
    void Bun.sleep(ms).then(() => this.up());
  }

  /** Отметка издателя на шине. */
  private async mark(): Promise<number | undefined> {
    try {
      const page = await this.feed.from('board').read('наблюдатель');
      return page.publisher?.mark;
    } catch (error) {
      if (error instanceof FeedError) return undefined;
      throw error;
    }
  }

  async freshMark(): Promise<void> {
    const was = await this.mark();
    await eventually(async () => (await this.mark()) !== was);
  }

  /** Издатель на связи, читатель подключён к концу журнала. */
  async connect(): Promise<void> {
    this.listen();
    await this.up();
    await eventually(async () => (await this.mark()) !== undefined);
    const loop = new PublisherLoop({
      app: 'school',
      publisher: this.board,
      feed: new HttpFeed({ url: `http://127.0.0.1:${this.busPort}` }, 25_000),
      stages: new EventStages({
        api: this.w.api,
        bus: this.w.bus,
        logger: this.w.app.logger,
        times: { stageMs: 6000, retryMs: [100, 500] },
      }),
      logger: this.w.app.logger,
      clock: Date.now,
      times: {
        pollMs: 200,
        downMs: 1000,
        resyncWaitMs: 6000,
        resyncMs: 100,
        resyncMaxMs: 6000,
      },
    });
    this.reading = loop.run(this.halt.signal);
    await eventually(() => this.progress.writes.length > 0);
  }

  async publish(...titles: string[]): Promise<void> {
    const file = join(this.temp.path, 'events.json');
    const events = titles.map((title) => added(title));
    await Bun.write(`${file}.new`, JSON.stringify(events));
    await rename(`${file}.new`, file);
  }

  /** Реакция ходит к издателю: не ответил — временный отказ. */
  async ask(): Promise<boolean> {
    const url = `http://127.0.0.1:${await this.port}`;
    const signal = AbortSignal.timeout(3000);
    const answer = await fetch(url, { keepalive: false, signal }).catch(
      () => undefined,
    );
    return answer?.ok === true;
  }

  messages(): string[] {
    return this.w.ctx.logs
      .filter((l) => l.source === 'feed-reader')
      .map((l) => l.message);
  }

  async [Symbol.asyncDispose]() {
    this.halt.abort();
    this.child?.kill('SIGKILL');
    await this.child?.exited;
    await this.reading;
    await this.unplug();
    this.temp.dispose();
  }
}

const unused = () => Promise.reject(new Error('источник — шина читателя'));

const temporary = () => CoreErrors.SERVER_INTERNAL.err();

/** `X` исполняет реакция, ходящая к издателю; `at` — номер попытки. */
function reaction(at: Bench, during: (attempt: number) => Promise<unknown>) {
  const state = { attempts: 0, done: false };
  at.w.behaviour.set('first', async (e) => {
    if ((e.payload as { title: string }).title !== 'X') return ok();
    state.attempts += 1;
    const own = await during(state.attempts);
    if (own !== undefined || !(await at.ask())) return temporary();
    state.done = true;
    return ok();
  });
  return state;
}

/** `Y` дошёл до последней реакции: `X` позади — исполнен или пропущен. */
const passed = (at: Bench) => () => at.w.calls.includes('wide:Y');

describe('FeedReader на шине процессами', () => {
  test.concurrent.each([
    ['убит SIGKILL в первой попытке, лежит 12 с', 'SIGKILL', 1200],
    ['остановлен SIGTERM на 3 с', 'SIGTERM', 300],
    ['убит и лежит 40 с: объявлен молчащим', 'SIGKILL', 4000],
  ] as const)(
    '%s — реакция исполнена',
    async (_case, signal, ms) => {
      await using at = new Bench();
      await at.connect();
      const x = reaction(at, async (n) => {
        if (n === 1) await at.down(signal, ms);
        return undefined;
      });

      await at.publish('X', 'Y');
      await eventually(passed(at));

      expect(x.done).toBe(true);
      expect(at.messages().filter((m) => m.includes('пропущен'))).toEqual([]);
      if (ms > 3000) {
        expect(at.messages()).toContain(
          'События издателя board не приходят: молчит',
        );
      }
    },
    30_000,
  );

  test.concurrent('убит сразу после отметки перед последней попыткой — реакция исполнена', async () => {
    await using at = new Bench();
    await at.connect();
    // Первые две попытки отказывают сами, при живом издателе.
    const x = reaction(at, async (n) => {
      if (n === 3) {
        await at.freshMark();
        await at.down('SIGKILL', 1200);
      }
      return n < 3 ? 'свой отказ' : undefined;
    });

    await at.publish('X', 'Y');
    await eventually(passed(at));

    expect(x.done).toBe(true);
    expect(x.attempts).toBeGreaterThan(3);
    expect(at.messages().filter((m) => m.includes('пропущен'))).toEqual([]);
  }, 30_000);

  test.concurrent('шина перезапущена над тем же файлом — пара записей, одна сверка', async () => {
    await using at = new Bench();
    at.feed = at.sqlite();
    await at.connect();
    await eventually(() => at.board.resyncs.count === 1);

    await at.unplug();
    await at.publish('X');
    await eventually(() => at.messages().length === 1);
    at.listen(at.sqlite());
    await eventually(() => at.w.calls.includes('wide:X'));
    // Ещё несколько опросов: второй пары и второй сверки нет.
    await Bun.sleep(1000);

    expect(at.messages()).toEqual([
      expect.stringContaining('События издателя board не приходят: нет ответа'),
      'События издателя board снова приходят',
    ]);
    expect(at.board.resyncs.count).toBe(2);
  }, 30_000);
});
