// bun work/works/2026-12-28-feed-flaky-tests/probes/lost.ts — проба ревью, около 20 с
// Издатель (настоящий FeedSender) под остановками и убийствами шины: каждое событие в журнале ровно раз?
import { Database } from 'bun:sqlite';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
const dir = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'lost-'));
mkdirSync(join(dir, 'bus')); mkdirSync(join(dir, 'pub'));
const root = join(import.meta.dir, '../../../..');
let port = 0;
async function up() {
  let ready = (_: number) => {};
  const url = new Promise<number>((r) => { ready = r; });
  let blocked = () => {};
  const child = Bun.spawn(['bun', join(import.meta.dir, 'bus-child.ts'), dir, String(port)], {
    ipc: (m: any) => { if (m.url) ready(Number(new URL(m.url).port)); if (m.blocked) blocked(); }, stdout: 'inherit', stderr: 'inherit' });
  port = await url;
  return { child, block: (ms: number) => new Promise<void>((r) => { blocked = r; child.send({ block: ms, stop: true }); }) };
}
let bus = await up();
const pub = Bun.spawn(['bun', join(root, 'src/app/feed/feed-publisher.process.test-kit.ts'), join(dir, 'pub'), `http://127.0.0.1:${port}`, '20'], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' });
const pport = Number(new TextDecoder().decode((await pub.stdout.getReader().read()).value));
const ids: string[] = [];
const write = async (t: string) => { ids.push(((await (await fetch(`http://127.0.0.1:${pport}/write`, { method: 'POST', body: JSON.stringify({ title: t }), keepalive: false })).json()) as any).eventId); };
const out = (st: string) => { const d = new Database(join(dir, 'pub/outgoing.db'), { readonly: true }); const n = (d.query('SELECT count(*) n FROM dmg_event WHERE status = ?').get(st) as any).n; d.close(); return n; };
let n = 0, stuck = 0;
for (let i = 0; i < 12; i++) {
  for (let k = 0; k < 3; k++) await write(`t${n++}`);
  await Bun.sleep(Math.random() * 120);
  if (i % 3 === 2) { bus.child.kill('SIGKILL'); for (let k = 0; k < 3; k++) await write(`t${n++}`); }
  else { await bus.block(400); for (let k = 0; k < 3; k++) await write(`t${n++}`); }
  await bus.child.exited;
  const w = out('new'); if (w > 0) stuck++;
  console.log(`круг ${i} ${i % 3 === 2 ? 'SIGKILL' : 'остановка'}: ждут ${w}`);
  bus = await up();
}
const end = Date.now() + 20_000;
while (out('new') > 0 && Date.now() < end) await Bun.sleep(50);
const d = new Database(join(dir, 'bus/feed.db'), { readonly: true });
const got = (d.query('SELECT event_id e FROM events').all() as any[]).map((r) => r.e);
console.log(JSON.stringify({ записано: ids.length, вЖурнале: got.length, уникальных: new Set(got).size, потеряно: ids.filter((x) => !got.includes(x)).length, new: out('new'), sent: out('sent'), refused: out('refused'), кругов_с_ожиданием: stuck }));
pub.kill('SIGKILL'); bus.child.kill('SIGKILL'); await Promise.all([pub.exited, bus.child.exited]); rmSync(dir, { recursive: true });
