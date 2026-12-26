// Цена: сколько стоит процесс при крупной очереди и сколько — чтение встроенной шины.
// REPO=<клон> bun cost.ts — до минуты.
import { join } from 'node:path';
import { AT, base, changed, dir, MemoryFeed, sender, SqliteFeed, MemoryLogger } from './lib';

async function drain(name: string, bases: number, count: number, size: number) {
  const stores = Array.from({ length: bases }, (_, i) => base(`${name}-${i}.db`));
  for (const [i, store] of stores.entries())
    for (let k = 0; k < count; k += 20)
      await store.commit([], Array.from({ length: Math.min(20, count - k) }, (_, n) => changed(`${name}-${i}-${k + n}`, AT + k + n, 'a'.repeat(size))));
  const feed = new SqliteFeed({ path: join(dir, `${name}-feed.db`), clock: Date.now, logger: new MemoryLogger() });
  const at = sender(feed, stores);
  let last = performance.now(), worst = 0;
  const timer = setInterval(() => { worst = Math.max(worst, performance.now() - last); last = performance.now(); }, 1);
  await Bun.sleep(5);
  const from = performance.now();
  const cpu = process.cpuUsage();
  at.start();
  const left = async () => (await Promise.all(stores.map((s) => s.state()))).reduce((n, s) => n + s.new, 0);
  while ((await left()) > 0) await Bun.sleep(5);
  const ms = performance.now() - from;
  const { user } = process.cpuUsage(cpu);
  clearInterval(timer);
  await at.stop();
  console.log(`${name}: баз ${bases}, по ${count} × ${(size / 1024).toFixed(0)} КиБ: ${ms.toFixed(0)} мс, процессор ${(user / 1000).toFixed(0)} мс, таймер стоял до ${worst.toFixed(0)} мс, RSS ${(process.memoryUsage.rss() / 2 ** 20).toFixed(0)} МиБ`);
}
await drain('mel', 1, 1000, 100);
await drain('krupn', 1, 100, 200 * 1024);
await drain('krupn3', 3, 100, 200 * 1024);

const memory = new MemoryFeed({ clock: Date.now });
const stores = [base('m1.db'), base('m2.db'), base('m3.db')];
for (const s of stores) await s.commit([], [changed(`${Math.random()}`)]);
const at = sender(memory, stores);
memory.attach('shop', at);
await memory.from('shop').read('school', null);
const from = performance.now();
for (let i = 0; i < 1000; i++) await memory.from('shop').read('school', null);
console.log(`пустое чтение встроенной шины, 3 базы: ${((performance.now() - from) / 1000).toFixed(3)} мс`);
process.exit(0);
