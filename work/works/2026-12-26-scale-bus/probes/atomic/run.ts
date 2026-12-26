import { Database } from 'bun:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Conflict, Store, put } from './store';
const dir = mkdtempSync(join(tmpdir(), 'bus-probe-'));
const spawn = (...args: string[]) => Bun.spawn(['bun', ...args], { cwd: import.meta.dir, stdin: 'ignore', stderr: 'inherit' }).exited;

const p = join(dir, 'm.db');
for (const at of [1, 2, 3, 4, 5]) {
  await spawn('killed.ts', p, String(at));
  const s = new Store(p);
  const recs = s.db.query(`SELECT count(*) n FROM rec WHERE uuid IN (?, ?)`).get(`a${at}`, `b${at}`) as { n: number };
  const evs = s.db.query(`SELECT count(*) n FROM event WHERE event_id LIKE ?`).get(`e${at}-%`) as { n: number };
  console.log(`убит на шаге ${at}: записей ${recs.n}, событий ${evs.n}`);
  s.db.close();
}

const c = new Store(join(dir, 'c.db'));
await c.commit([put('a', undefined, 1), put('b', undefined, 1)], []);
const ev = (id: string, at: number) => ({ eventId: id, name: 'x', aggregateId: 'a', occurredAt: at });
const res = await c.commit([put('a', 1, 2), put('b', 7, 8)], [ev('c1', 1)]).then(() => 'записано', (e) => (e instanceof Conflict ? 'конфликт' : String(e)));
console.log('устаревшая вторая запись:', res, JSON.stringify(c.db.query('SELECT uuid, version FROM rec').all()), 'событий', c.pending(9).length);

const bus = new Database(join(dir, 'bus.db'), { create: true });
bus.run('CREATE TABLE j (seq INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT UNIQUE)');
let posts = 0;
const server = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) {
  posts++;
  const q = bus.query('INSERT OR IGNORE INTO j (event_id) VALUES (?)');
  const list = (await req.json()) as { eventId: string }[];
  bus.transaction(() => { for (const e of list) q.run(e.eventId); })();
  return Response.json({});
} });
const [s1, s2] = [new Store(join(dir, 's1.db')), new Store(join(dir, 's2.db'))];
for (let i = 1; i <= 250; i++) await (i % 2 ? s1 : s2).commit([], [ev(`o${i}`, i)]);
await spawn('sender.ts', server.url.href, join(dir, 's1.db'), join(dir, 's2.db'), 'kill');
console.log('после kill: в журнале', (bus.query('SELECT count(*) n FROM j').get() as { n: number }).n, 'не отмечено', s1.pending(999).length + s2.pending(999).length);
// Два отправителя разом: порядок и один раз.
await Promise.all([1, 2].map(() => spawn('sender.ts', server.url.href, join(dir, 's1.db'), join(dir, 's2.db'), 'go')));
const ids = bus.query<{ event_id: string }, []>('SELECT event_id FROM j ORDER BY seq').all().map((r) => Number(r.event_id.slice(1)));
console.log('в журнале', ids.length, 'по порядку', ids.every((n, i) => n === i + 1), 'запросов', posts, 'не отмечено', s1.pending(999).length + s2.pending(999).length);
server.stop(true);
