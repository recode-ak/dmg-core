// bun copy.ts [stale|fresh] [big] — из корня копии.
// Ревью Ф2а: копия feed.db во время чтения; два отправителя; feed.db = база модуля.
import { Database } from 'bun:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FeedReader } from '../../../../../src/app/feed/feed-reader';
import { SqliteFeed } from '../../../../../src/app/sqlite/sqlite-feed';
import { SqliteStore } from '../../../../../src/app/sqlite/sqlite-store';
import { ShopModuleDef } from '../../../../../src/app/sqlite/sqlite-store.test-kit';
import { ok } from '../../../../../src/kernel/result/result';
import { MemoryLogger } from '../../../../../src/testing/memory-logger';

const dir = mkdtempSync(join(tmpdir(), 'feed-copy-'));
const env = (id: string, size = 10): any => ({
  name: 'a.b.c', payload: { text: 'x'.repeat(size) }, eventId: id, occurredAt: 1, aggregateId: 'x',
  cause: { kind: 'job', job: 'j', runId: 'r' }, correlationId: 'c',
});
let skew = 0;
const clock = () => Date.now() + skew;

console.log('1. два отправителя, два экземпляра шины, очередь общая — 300 событий партиями по 10');
{
  const path = join(dir, 'two.db');
  const all = Array.from({ length: 300 }, (_, i) => `e${String(i).padStart(3, '0')}`);
  const run = async (r: string) => {
    const feed = new SqliteFeed({ path, clock, logger: new MemoryLogger() });
    for (let i = 0; i < 300; i += 10) {
      const b = { run: r, events: all.slice(i, i + 10).map((id) => ({ from: 'p', envelope: env(id), to: 'all' as const })) };
      await feed.send('p', b);
      if (i % 30 === 0) await feed.send('p', b); // ответ потерян
      await Bun.sleep(Math.random() * 5);
    }
  };
  await Promise.all([run('r1'), run('r2')]);
  const feed = new SqliteFeed({ path, clock, logger: new MemoryLogger() });
  const got: string[] = [];
  for (let c: any = null; ; ) { const p: any = await feed.from('p').read('q', c); got.push(...p.events.map((e: any) => e.envelope.eventId)); c = p.next; if (!p.events.length) break; }
  console.log('   получено', got.length, 'по порядку', JSON.stringify(got) === JSON.stringify(all));
}

const path = join(dir, 'feed.db');
if (process.argv[3] === 'big') {
  console.log('2. VACUUM INTO журнала: сколько держит файл');
  const feed = new SqliteFeed({ path, clock, logger: new MemoryLogger() });
  for (let i = 0; i < 50; i++) await feed.send('p', { run: 'r', events: Array.from({ length: 100 }, (_, k) => ({ from: 'p', envelope: env(`${i}-${k}`, 100_000), to: 'all' as const })) });
  const db = new Database(path, { readonly: true });
  const t = performance.now();
  db.run(`VACUUM INTO '${join(dir, 'copy.db')}'`);
  console.log('   ~500 МиБ:', (performance.now() - t).toFixed(0), 'мс');
  db.close();
}

console.log('3. читатель, пока другой процесс держит файл на чтение 4 с (копия), издатель жив');
{
  const logger = new MemoryLogger();
  const feed = new SqliteFeed({ path, clock, logger });
  await feed.send('p', { run: 'r', events: [] });
  let resyncs = 0, place: any;
  const context: any = { bus: { publish: async () => {} }, logger, clock };
  const reader = new FeedReader({
    app: 'q', api: { defs: [], reactionsTo: () => [], react: async () => ok(undefined) } as any, context,
    publishers: [{ name: 'p', modules: [], source: feed.from('p'), progress: { read: async () => place, write: async (v: any) => { place = v; } } as any, resync: async () => { resyncs++; return ok(undefined); } }],
  });
  reader.start();
  await Bun.sleep(1000);
  console.log('   сверок до', resyncs);
  // Отметка читателя устарела (stale) или свежа (fresh); издатель отметился только что.
  if (process.argv[2] !== 'fresh') skew = 60_000;
  await feed.send('p', { run: 'r', events: [] });
  const holder = new Database(path);
  holder.run('BEGIN'); holder.query('SELECT count(*) FROM publishers').get();
  await Bun.sleep(4000);
  holder.run('ROLLBACK'); holder.close();
  await feed.send('p', { run: 'r', events: [] });
  await Bun.sleep(13_000);
  await reader.stop();
  console.log('   сверок после', resyncs);
  for (const r of logger.records) console.log('   ', r.level, r.message);
}

console.log('4. путь базы модуля вместо feed.db');
for (const version of [0, 2]) {
  const p = join(dir, `shop${version}.db`);
  const store = new SqliteStore({ path: p, modules: [ShopModuleDef], clock });
  await store.commit([], [{ ...env('e1'), name: 'shop.rec.noted' }]);
  const db = new Database(p); db.run(`PRAGMA user_version = ${version}`);
  const out = await new SqliteFeed({ path: p, clock, logger: new MemoryLogger() }).send('p', { run: 'r', events: [] }).then(() => 'принято', (e) => e.message);
  console.log(`   user_version продукта ${version}:`, out, '| стало', JSON.stringify(db.query('PRAGMA user_version').get()), db.query("SELECT group_concat(name) n FROM sqlite_master WHERE type='table'").get());
  db.close();
}
