// Крупные события: что стоит времени — чтение очереди, шина или отметка.
// bun heavy.ts [сколько событий] — секунды.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { route } from '#core/app/feed/route';
import { SqliteFeed } from '#core/app/sqlite/sqlite-feed';
import { SqliteStore } from '#core/app/sqlite/sqlite-store';
import { ContractEvents, ContractModuleDef, envelope, ShopModuleDef } from '#core/app/sqlite/sqlite-store.test-kit';
import { MemoryLogger } from '#core/testing/memory-logger';

const count = Number(process.argv[2] ?? 40);
const dir = mkdtempSync(join(tmpdir(), 'heavy-probe-'));
const store = new SqliteStore({
  path: join(dir, 's.db'), modules: [ShopModuleDef], clock: Date.now,
  outgoing: { modules: [ContractModuleDef], routes: [route(ContractEvents.changed, 'all'), route(ContractEvents.closed, 'all')] },
});
const feed = new SqliteFeed({ path: join(dir, 'feed.db'), clock: Date.now, logger: new MemoryLogger() });
const spent: Record<string, number[]> = {};
async function timed<T>(name: string, work: () => Promise<T>): Promise<T> {
  const from = performance.now();
  const result = await work();
  (spent[name] ??= []).push(performance.now() - from);
  return result;
}
const text = 'a'.repeat(200 * 1024);
for (let i = 0; i < count; i += 5) {
  await timed('commit 5', () => store.commit([], [0, 1, 2, 3, 4].map((n) => envelope(`h-${i + n}`, text))));
}
for (;;) {
  const all = await timed('pending(100)', () => store.pending(100));
  const found = all.slice(0, 5);
  if (found.length === 0) break;
  await timed('pending(5)', () => store.pending(5));
  await timed('send 5', () => feed.send('shop', { run: 'r', events: found.map((e) => ({ from: 'shop', envelope: e, to: 'all' })) }));
  await timed('mark 5', () => store.mark(found.map((e) => ({ eventId: e.eventId, status: 'sent' }))));
}
for (const [name, ms] of Object.entries(spent)) {
  const sorted = ms.toSorted((a, b) => a - b);
  console.log(`${name}: раз ${ms.length}, медиана ${sorted[ms.length >> 1]!.toFixed(0)} мс, худшее ${sorted.at(-1)!.toFixed(0)} мс`);
}
rmSync(dir, { recursive: true });
