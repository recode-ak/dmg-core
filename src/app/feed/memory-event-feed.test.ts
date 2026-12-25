import { describe, expect, test } from 'bun:test';
import { eventFeedContract } from '#core/testing/event-feed-contract';
import { TempDir } from '#core/testing/temp-dir';
import type { EventFeed, FeedPage } from './feed.types';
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
