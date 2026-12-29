// Отправитель настоящими процессами над общими файлами: убитый `SIGKILL`,
// чужая запись в базу и двое разом.
import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { MemoryLogger } from '#core/testing/memory-logger';
import { TempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import { until } from '#core/testing/until';
import type { EventEnvelope } from '../events/event-envelope';
import { envelope, ShopModuleDef } from '../sqlite/sqlite-store.test-kit';
import type { FeedCursor, FeedPage } from './feed.types';
import { FeedSender } from './feed-sender';
import { openBase, openFeed, patiently } from './feed-sender.process.test-kit';

const KIT = `${import.meta.dir}/feed-sender.process.test-kit.ts`;

/** Каталог и процессы случая: снимаются и при падении. */
class Bench {
  private readonly temp = TempDir.create('feed-sender-processes-');
  private readonly started: Bun.Subprocess[] = [];
  readonly dir = this.temp.path;

  spawn(mode: 'send' | 'die' | 'write') {
    const child = Bun.spawn(['bun', KIT, this.dir, mode], {
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'inherit',
    });
    this.started.push(child);
    return child;
  }

  /** `eventId` со статусом `status` в базе. */
  ids(name: 'a.db' | 'b.db', status: string): Promise<string[]> {
    return patiently(() => {
      const db = new Database(`${this.dir}/${name}`);
      try {
        return db
          .query<{ id: string }, [string]>(
            'SELECT event_id AS id FROM dmg_event WHERE status = ? ORDER BY seq',
          )
          .all(status)
          .map((r) => r.id);
      } finally {
        db.close();
      }
    });
  }

  /** `eventId` всего журнала шины. */
  async journal(): Promise<string[]> {
    const source = openFeed(this.dir).from('shop');
    const found: string[] = [];
    let after: FeedCursor | null = null;
    for (;;) {
      const page: FeedPage = await patiently(() =>
        source.read('school', after),
      );
      if (page.kind !== 'page' || page.events.length === 0) return found;
      found.push(
        ...page.events.map((e) => (e.envelope as EventEnvelope).eventId),
      );
      after = page.next;
    }
  }

  async [Symbol.asyncDispose]() {
    for (const child of this.started) child.kill('SIGKILL');
    await Promise.all(this.started.map((child) => child.exited));
    this.temp.dispose();
  }
}

/** Отправитель этого процесса. */
const own = (at: Bench) =>
  new FeedSender(
    {
      app: 'shop',
      feed: openFeed(at.dir),
      stores: [openBase(at.dir, 'a.db'), openBase(at.dir, 'b.db')],
      api: { defs: [ShopModuleDef] },
      logger: new MemoryLogger(),
      clock: Date.now,
    },
    { pollMs: 5, markMs: 60_000, downMs: 20 },
  );

const ready = async (child: ReturnType<Bench['spawn']>) => {
  await child.stdout.getReader().read();
};

describe('FeedSender процессами', () => {
  test('убит между ответом шины и отметкой — новый отмечает, в журнале одно', async () => {
    await using at = new Bench();
    await openBase(at.dir, 'a.db').commit([], [envelope(1)]);

    const child = at.spawn('die');
    await child.exited;

    expect(child.signalCode).toBe('SIGKILL');
    expect(await at.ids('a.db', 'new')).toEqual([testUuid(1)]);
    expect(await at.journal()).toEqual([testUuid(1)]);

    const sender = own(at);
    await sender.flush();

    expect(await at.ids('a.db', 'sent')).toEqual([testUuid(1)]);
    expect(await at.journal()).toEqual([testUuid(1)]);
  }, 60_000);

  test('пишет другой процесс — отправляет этот', async () => {
    await using at = new Bench();
    await openBase(at.dir, 'b.db').commit([], [envelope(2)]);
    const sender = own(at);
    sender.start();
    try {
      await until(
        async () => (await at.ids('b.db', 'sent')).length === 1,
        () => 'отправка из b.db',
      );

      expect(await at.spawn('write').exited).toBe(0);
      await until(
        async () => (await at.ids('a.db', 'sent')).length === 1,
        () => 'отправка записанного другим процессом',
      );

      expect(await at.journal()).toEqual([testUuid(2), testUuid(1)]);
    } finally {
      await sender.stop();
    }
  }, 60_000);

  test('два процесса разом, 300 событий в двух базах — каждое раз, по порядку', async () => {
    await using at = new Bench();
    const events = (from: number) =>
      Array.from({ length: 150 }, (_, i) => envelope(from + i));
    const [a, b] = [events(1), events(1001)];
    const both = [at.spawn('send'), at.spawn('send')];
    await Promise.all(both.map(ready));

    await patiently(() => openBase(at.dir, 'a.db').commit([], a));
    await patiently(() => openBase(at.dir, 'b.db').commit([], b));
    await until(
      async () =>
        (await at.ids('a.db', 'sent')).length === 150 &&
        (await at.ids('b.db', 'sent')).length === 150,
    );

    const found = await at.journal();
    const idsOf = (list: readonly EventEnvelope[]) =>
      list.map((e) => e.eventId);
    expect(found.length).toBe(300);
    for (const list of [idsOf(a), idsOf(b)]) {
      expect(found.filter((id) => list.includes(id))).toEqual(list);
    }
    for (const child of both) child.stdin.end();
    expect(await Promise.all(both.map((child) => child.exited))).toEqual([
      0, 0,
    ]);
  }, 60_000);
});
