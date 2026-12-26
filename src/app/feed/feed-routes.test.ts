import { describe, expect, test } from 'bun:test';
import { TodoModuleDef } from '#core/testing/example/platform/domain/todo/index';
import { RecordingBus } from '#core/testing/memory-bus';
import { MemoryLogger } from '#core/testing/memory-logger';
import { FeedOutbox } from './feed-outbox';
import { MemoryEventFeed } from './memory-event-feed';

// Отказы объявления разобраны в feed-outbox.test.ts и sqlite-store.test.ts;
// здесь — только чьё имя в начале текста.
describe('routesByName', () => {
  test('отказ FeedOutbox начинается с его имени', () => {
    const build = () =>
      new FeedOutbox({
        bus: new RecordingBus([]),
        feed: new MemoryEventFeed(() => 0),
        logger: new MemoryLogger(),
        modules: [TodoModuleDef],
        routes: [],
      });
    expect(build).toThrow(/^FeedOutbox: модуль todo — не внешний контракт/);
  });
});
