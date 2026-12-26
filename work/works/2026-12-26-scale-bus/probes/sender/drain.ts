// Разбор очереди со встроенной шиной-файлом: стоит ли процесс, и цена опроса.
// bun drain.ts — 3 с; застрял диск — до 15 с, и процесс стоит вместе с ним.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { route } from '#core/app/feed/route';
import { SqliteFeed } from '#core/app/sqlite/sqlite-feed';
import { SqliteStore } from '#core/app/sqlite/sqlite-store';
import { ContractEvents, ContractModuleDef, envelope, ShopModuleDef } from '#core/app/sqlite/sqlite-store.test-kit';
import { MemoryLogger } from '#core/testing/memory-logger';

const dir = mkdtempSync(join(tmpdir(), 'sender-probe-'));
const logger = new MemoryLogger();
const outgoing = {
  modules: [ContractModuleDef],
  routes: [route(ContractEvents.changed, 'all'), route(ContractEvents.closed, 'all')],
};
const open = (name: string) =>
  new SqliteStore({ path: join(dir, name), modules: [ShopModuleDef], clock: Date.now, outgoing });

async function drain(name: string, count: number, text: string, take: number, breath: boolean) {
  const store = open(`${name}.db`);
  await store.commit([], Array.from({ length: count }, (_, i) => envelope(`${name}-${i}`, text)));
  const feed = new SqliteFeed({ path: join(dir, `${name}-feed.db`), clock: Date.now, logger });
  let last = performance.now();
  let worst = 0;
  const timer = setInterval(() => {
    worst = Math.max(worst, performance.now() - last);
    last = performance.now();
  }, 1);
  await Bun.sleep(5);
  const from = performance.now();
  let batches = 0;
  for (;;) {
    const found = (await store.pending(100)).slice(0, take);
    if (found.length === 0) break;
    await feed.send('shop', { run: 'r', events: found.map((e) => ({ from: 'shop', envelope: e, to: 'all' })) });
    await store.mark(found.map((e) => ({ eventId: e.eventId, status: 'sent' })));
    batches++;
    if (breath) await new Promise((r) => setTimeout(r, 0));
  }
  const ms = performance.now() - from;
  await Bun.sleep(5);
  clearInterval(timer);
  console.log(`${name}: ${count} событий, партий ${batches}, ${ms.toFixed(0)} мс, таймер стоял до ${worst.toFixed(0)} мс`);
}

await drain('bez-pauzy', 5000, 'задача', 100, false);
await drain('s-pauzoy', 5000, 'задача', 100, true);
await drain('krupnye', 100, 'a'.repeat(200 * 1024), 5, true);

const idle = open('idle.db');
await idle.commit([], Array.from({ length: 20000 }, (_, i) => envelope(`i-${i}`)));
for (;;) {
  const found = await idle.pending(5000);
  if (found.length === 0) break;
  await idle.mark(found.map((e) => ({ eventId: e.eventId, status: 'sent' })));
}
const from = performance.now();
for (let i = 0; i < 1000; i++) await idle.pending(100);
console.log(`пустой опрос при 20 000 отправленных: ${((performance.now() - from) / 1000).toFixed(3)} мс`);
rmSync(dir, { recursive: true });
