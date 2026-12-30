/**
 * Отправитель отдельным процессом: `bun feed-sender.process.test-kit.ts
 * <каталог> <send|die|write>`. Базы `a.db` и `b.db`, шина — `feed.db`.
 * `send` — настоящий `FeedSender`; первая строка вывода — готов; stdin закрыт —
 * остановка и код 0. `die` — то же, но вместо отметки убивает себя `SIGKILL`.
 * `write` — только пишет одно событие в `a.db`.
 */
import { join } from 'node:path';
import { MemoryLogger } from '#core/testing/memory-logger';
import { testUuid } from '#core/testing/test-uuid';
import { SqliteFeed } from '../sqlite/sqlite-feed';
import { isBusy } from '../sqlite/sqlite-file';
import { SqliteStore } from '../sqlite/sqlite-store';
import {
  ContractEvents,
  ContractModuleDef,
  envelope,
  ShopModuleDef,
} from '../sqlite/sqlite-store.test-kit';
import type { Outgoing } from './feed.types';
import { FeedSender } from './feed-sender';
import { route } from './route';

export const openBase = (dir: string, name: 'a.db' | 'b.db') =>
  new SqliteStore({
    path: join(dir, name),
    modules: [ShopModuleDef],
    clock: Date.now,
    outgoing: {
      modules: [ContractModuleDef],
      routes: [
        route(ContractEvents.changed, 'all'),
        route(ContractEvents.closed, 'all'),
      ],
    },
  });

export const openFeed = (dir: string) =>
  new SqliteFeed({
    path: join(dir, 'feed.db'),
    clock: Date.now,
    logger: new MemoryLogger(),
  });

/** Сторож повтора — как у `until`: замок, не отпущенный никогда, — отказ. */
const GUARD_MS = 30_000;

/**
 * Файл держат отправители: обращение теста повторяется, пока он занят, —
 * отказ значит, что ничего не прочитано и не записано. Занят дольше сторожа —
 * наружу последний отказ.
 */
export async function patiently<T>(work: () => T | Promise<T>): Promise<T> {
  const deadline = performance.now() + GUARD_MS;
  for (;;) {
    try {
      return await work();
    } catch (error) {
      if (!isBusy(error) || performance.now() > deadline) throw error;
    }
    await Bun.sleep(2);
  }
}

/** Убит после ответа шины, до отметки. */
const dying = (store: Outgoing): Outgoing => ({
  modules: store.modules,
  outgoing: store.outgoing,
  pending: (limit) => store.pending(limit),
  mark: async () => {
    process.kill(process.pid, 'SIGKILL');
  },
  resend: (eventId) => store.resend(eventId),
  state: () => store.state(),
});

async function main(dir: string, mode: string) {
  if (mode === 'write') {
    await patiently(() =>
      openBase(dir, 'a.db').commit([], [envelope(testUuid(1))]),
    );
    return;
  }
  const stores = [openBase(dir, 'a.db'), openBase(dir, 'b.db')];
  const sender = new FeedSender(
    {
      app: 'shop',
      feed: openFeed(dir),
      stores: mode === 'die' ? stores.map(dying) : stores,
      api: { defs: [ShopModuleDef] },
      logger: new MemoryLogger(),
      clock: Date.now,
    },
    { pollMs: 5, markMs: 60_000, downMs: 20 },
  );
  sender.start();
  process.stdout.write('ready\n');
  for await (const _ of Bun.stdin.stream());
  await sender.stop();
}

if (import.meta.main) {
  const [dir = '', mode = ''] = process.argv.slice(2);
  await main(dir, mode);
  process.exit(0);
}
