import { describe, expect, test } from 'bun:test';
import { eventFeedContract } from '#core/testing/event-feed-contract';
import { TempDir } from '#core/testing/temp-dir';
import type { EventFeed, FeedCursor, FeedPage } from './feed.types';
import { MemoryEventFeed } from './memory-event-feed';

eventFeedContract({
  name: 'MemoryEventFeed',
  open: ({ clock }) => ({ feed: new MemoryEventFeed(clock) }),
}).describe();

/** Имена случаев контракта, на которых лента-мутант краснеет. */
async function failed(
  broken: (feed: MemoryEventFeed) => EventFeed,
): Promise<string[]> {
  const contract = eventFeedContract({
    name: 'мутант',
    open: ({ clock }) => ({ feed: broken(new MemoryEventFeed(clock)) }),
  });
  const red: string[] = [];
  for (const scenario of contract.scenarios()) {
    using dir = TempDir.create();
    await scenario.run(dir).catch(() => red.push(scenario.name.split(' ')[0]!));
  }
  return red;
}

const reading = (
  feed: MemoryEventFeed,
  change: (page: FeedPage) => FeedPage,
): EventFeed => ({
  append: (entries) => feed.append(entries),
  read: async (app, after) => change(await feed.read(app, after)),
});

describe('контракт ленты ловит поломки', () => {
  test('партия по одному — случай 4', async () => {
    const red = await failed((feed) => ({
      read: (app, after) => feed.read(app, after),
      append: async (entries) => {
        for (const entry of entries) await feed.append([entry]);
      },
    }));
    expect(red).toContain('4');
  });

  test.each([
    ['с нуля', 1],
    ['дробные', -0.5],
  ])('номера %s — случай 2а', async (_, shift) => {
    const lower = (cursor: FeedCursor | null) =>
      cursor && { ...cursor, seq: cursor.seq - shift };
    const red = await failed((feed) => ({
      append: (entries) => feed.append(entries),
      read: async (app, after) => {
        const asked = after && { ...after, seq: after.seq + shift };
        const page = await feed.read(app, asked);
        if (page.kind === 'lost') {
          return { kind: 'lost', head: lower(page.head) };
        }
        return {
          kind: 'page',
          events: page.events.map((e) => ({ ...e, seq: e.seq - shift })),
          next: lower(page.next),
        };
      },
    }));
    expect(red).toEqual(['2а']);
  });

  test('адресат не различается — случаи 7 и 8а', async () => {
    const red = await failed((feed) => ({
      read: (app, after) => feed.read(app, after),
      append: (entries) =>
        feed.append(entries.map((e) => ({ ...e, to: 'all' as const }))),
    }));
    expect(red).toEqual(['7', '8а']);
  });

  test('вместо lost — пустая страница: случаи 11, 12, 13', async () => {
    const red = await failed((feed) =>
      reading(feed, (page) =>
        page.kind === 'lost'
          ? { kind: 'page', events: [], next: page.head }
          : page,
      ),
    );
    expect(red).toEqual(['11', '12', '12а', '13']);
  });

  test('next всегда конец ленты — пропуск на второй странице', async () => {
    const red = await failed((feed) => ({
      append: (entries) => feed.append(entries),
      read: async (app, after) => {
        const page = await feed.read(app, after);
        const head = await feed.read(app);
        return page.kind === 'page' && head.kind === 'page'
          ? { ...page, next: head.next }
          : page;
      },
    }));
    expect(red).toContain('3');
    expect(red).toContain('16');
  });
});

describe('контракт ленты закрывает открытое', () => {
  test('в каждом случае, и когда случай упал', async () => {
    let opened = 0;
    let closed = 0;
    const contract = eventFeedContract({
      name: 'с закрытием',
      open: ({ clock }) => {
        opened += 1;
        const feed = new MemoryEventFeed(clock);
        return {
          // Запись не проходит: случаи с записью падают.
          feed: {
            read: (app, after) => feed.read(app, after),
            append: () => Promise.reject(new Error('нет записи')),
          },
          close: async () => {
            await Bun.sleep(0);
            closed += 1;
          },
        };
      },
    });
    let red = 0;
    for (const scenario of contract.scenarios()) {
      using dir = TempDir.create();
      await scenario.run(dir).catch(() => {
        red += 1;
      });
      expect(closed).toBe(opened);
    }
    expect(red).toBeGreaterThan(0);
    expect(opened).toBe(contract.scenarios().length);
  });
});
