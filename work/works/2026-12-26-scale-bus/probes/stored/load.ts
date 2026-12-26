// Ревью Ф3б: 4 пишущих процесса кладут события через StoredOutbox в один файл,
// пятый отправляет; пишущих по очереди убивают SIGKILL. Сверка: каждое событие,
// чей put вернулся, в шине один раз и по порядку своего писателя.
// Запуск: REPO=<клон> bun load.ts
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const root = process.env.REPO ?? process.cwd();
const at = (p: string) => import(`${root}/src/${p}.ts`);
const { SqliteStore } = await at('app/sqlite/sqlite-store');
const { SqliteFeed } = await at('app/sqlite/sqlite-feed');
const { StoredOutbox } = await at('app/feed/stored-outbox');
const { FeedSender } = await at('app/feed/feed-sender');
const { route } = await at('app/feed/route');
const { MemoryLogger } = await at('testing/memory-logger');
const { envelope, ShopModuleDef, ContractModuleDef, ContractEvents } = await at('app/sqlite/sqlite-store.test-kit');
const [dir0, who] = process.argv.slice(2);
const store = (dir: string) => new SqliteStore({
  path: join(dir, 'out.db'), modules: [ShopModuleDef], clock: Date.now,
  outgoing: { modules: [ContractModuleDef], routes: [route(ContractEvents.changed, 'all'), route(ContractEvents.closed, 'all')] },
});
if (who) {
  const errors = { error: (_: string, m: string, meta: any) => appendFileSync(join(dir0!, 'errors'), `${m} ${meta?.reason}\n`), warn() {}, info() {}, debug() {} };
  const next = { put: async (es: any[]) => appendFileSync(join(dir0!, `next-${who}`), es.map((e) => `${e.eventId}\n`).join('')) };
  const box = new StoredOutbox({ store: store(dir0!), next, logger: errors as any });
  for (let n = 0; ; n += 2) {
    // Две партии разом: порядок держит Lock.
    await Promise.all([0, 1].map((i) => box.put([envelope(`${who}-${n + i}`, 'x', undefined, 1, Date.now())])));
    await Bun.sleep(5);
  }
}
const dir = mkdtempSync(join(tmpdir(), 'stored-load-'));
const kids = new Set<any>();
let made = 0;
const spawn = () => { const k = Bun.spawn(['bun', import.meta.path, dir, `w${made++}`], { stdin: 'ignore', stderr: 'inherit' }); kids.add(k); return k; };
try {
  const logger = new MemoryLogger();
  const feed = new SqliteFeed({ path: join(dir, 'feed.db'), clock: Date.now, logger });
  const sender = new FeedSender({ app: 'shop', feed, stores: [store(dir)], api: { defs: [ShopModuleDef] }, logger, clock: Date.now }, { pollMs: 20, markMs: 1000, downMs: 100 });
  sender.start();
  const live = [spawn(), spawn(), spawn(), spawn()];
  for (let i = 0; i < 12; i++) { await Bun.sleep(1500); const k = live.shift()!; k.kill('SIGKILL'); await k.exited; kids.delete(k); live.push(spawn()); }
  for (const k of kids) { k.kill('SIGKILL'); await k.exited; }
  kids.clear();
  await sender.flush(); await sender.stop();
  const got: string[] = [];
  let after: any = null;
  // Отправитель прощался — читаем файл прямо.
  const { Database } = await import('bun:sqlite');
  const db = new Database(join(dir, 'feed.db'));
  for (const r of db.query('SELECT event_id AS id FROM events ORDER BY seq').all() as any[]) got.push(r.id);
  db.close();
  const next: string[] = []; let disorderNext = 0;
  for (let i = 0; i < made; i++) { let t = ''; try { t = readFileSync(join(dir, `next-w${i}`), 'utf8'); } catch {} const ids = t.trim().split('\n').filter(Boolean); disorderNext += disorder(ids); next.push(...ids); }
  let errors = ''; try { errors = readFileSync(join(dir, 'errors'), 'utf8'); } catch {}
  const set = new Set(got);
  console.log({ писателей: made, next: next.length, вШине: got.length, повторов: got.length - set.size, потеряно: next.filter((id) => !set.has(id)).length, ошибокЗаписи: errors.split('\n').filter(Boolean).length, перестановокNext: disorderNext, перестановокШина: disorder(got), лог: logger.records.map((r: any) => r.message) });
} finally { for (const k of kids) k.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true }); }
function disorder(ids: string[]) { const last = new Map<string, number>(); let bad = 0; for (const id of ids) { const [w, n] = id.split('-') as [string, string]; if (Number(n) < (last.get(w) ?? -1)) bad++; last.set(w, Number(n)); } return bad; }
