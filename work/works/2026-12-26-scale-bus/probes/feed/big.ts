// Ревью Ф2а: журнал на 100 тыс. событий — планы, чтение, отправка, чистка. bun big.ts
import { Database } from 'bun:sqlite';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryFeed } from '../../../../../src/app/feed/memory-feed';
import { SqliteFeed } from '../../../../../src/app/sqlite/sqlite-feed';
import { MemoryLogger } from '../../../../../src/testing/memory-logger';

const N = Number(process.argv[2] ?? 100_000);
let now = Date.UTC(2026, 11, 26);
const env = (id: string): any => ({
  name: 'a.b.c', payload: { text: 'x'.repeat(700) }, eventId: id, occurredAt: now, aggregateId: 'x',
  cause: { kind: 'job', job: 'j', runId: 'r' }, correlationId: 'c',
});
const path = join(mkdtempSync(join(tmpdir(), 'feed-big-')), 'feed.db');
const sq = new SqliteFeed({ path, clock: () => now, logger: new MemoryLogger() });
const mem = new MemoryFeed({ clock: () => now });
const time = async (label: string, call: () => Promise<any>) => {
  const t = performance.now();
  const r = await call();
  const got = r?.kind ? `${r.kind} ${r.events?.length ?? ''}` : '';
  console.log(`  ${label}: ${(performance.now() - t).toFixed(1)} мс ${got}`);
};
for (const [name, feed] of [['sqlite', sq], ['memory', mem]] as const) {
  console.log(name);
  // 90 % — p, адресованы бот'у; остальное — всем от r
  await time(`заполнение ${N}, партии по 1000`, async () => {
    for (let i = 0; i < N; i += 1000) {
      const from = i % 10_000 === 0 ? 'r' : 'p';
      await feed.send(from, { run: '1', events: Array.from({ length: 1000 }, (_, k) => ({ from, envelope: env(`${i + k}`), to: from === 'p' ? { app: 'бот' } : 'all' })) });
    }
  });
  await feed.send('p', { run: '1', events: [] });
  await feed.send('r', { run: '1', events: [] });
  await time('пустая партия', () => feed.send('p', { run: '1', events: [] }));
  await time('партия 100', () => feed.send('p', { run: '1', events: Array.from({ length: 100 }, (_, k) => ({ from: 'p', envelope: env(`z${k}`), to: 'all' as const })) }));
  const head: any = await feed.from('p').read('q');
  await time('чтение без after', () => feed.from('p').read('q'));
  await time('чтение с конца', () => feed.from('p').read('q', head.next));
  await time('с начала, своих мало (90 % чужому)', () => feed.from('p').read('q', null));
  await time('с начала, все свои', () => feed.from('p').read('бот', null));
  await time('с начала, редкий издатель', () => feed.from('r').read('q', null));
}
const db = new Database(path);
console.log('файл', (statSync(path).size / 2 ** 20).toFixed(0), 'МиБ');
for (const q of [
  "SELECT seq, event_id, envelope FROM events WHERE publisher = 'p' AND seq > 5 AND envelope IS NOT NULL AND (app IS NULL OR app = 'q') ORDER BY seq LIMIT 101",
  'SELECT max(+seq) FROM events WHERE at < 5',
  "SELECT 1 FROM events WHERE seq = 5 AND event_id = 'x'",
  'SELECT seq FROM events ORDER BY seq DESC LIMIT 1',
  "SELECT 1 FROM publishers WHERE name = 'x' UNION ALL SELECT 1 FROM readers WHERE name = 'x'",
]) console.log(' план:', db.query(`EXPLAIN QUERY PLAN ${q}`).all().map((r: any) => r.detail).join(' | '));
db.close();
now += 31 * 86400_000;
const gaps: number[] = [];
let last = performance.now();
const timer = setInterval(() => { const t = performance.now(); gaps.push(t - last); last = t; }, 5);
await time('чистка всего одной партией (sqlite)', () => sq.send('p', { run: '1', events: [] }));
await time('следующая пустая', () => sq.send('p', { run: '1', events: [] }));
await Bun.sleep(20);
clearInterval(timer);
console.log('  наибольшая остановка цикла событий', Math.max(...gaps).toFixed(0), 'мс');
