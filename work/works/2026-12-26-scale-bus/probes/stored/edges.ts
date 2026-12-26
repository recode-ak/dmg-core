// Ревью Ф3б: края StoredOutbox. Запуск: REPO=<клон> bun edges.ts
import { Database } from 'bun:sqlite';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = process.env.REPO ?? process.cwd();
const at = (p: string) => import(`${root}/src/${p}.ts`);
const { SqliteStore } = await at('app/sqlite/sqlite-store');
const { SqliteFeed } = await at('app/sqlite/sqlite-feed');
const { StoredOutbox } = await at('app/feed/stored-outbox');
const { FeedSender } = await at('app/feed/feed-sender');
const { MemoryFeed } = await at('app/feed/memory-feed');
const { route } = await at('app/feed/route');
const { MemoryLogger } = await at('testing/memory-logger');
const kit = await at('app/sqlite/sqlite-store.test-kit');
const { envelope, ShopModuleDef, ContractModuleDef, ContractEvents } = kit;

const dir = mkdtempSync(join(tmpdir(), 'stored-edges-'));
const unhandled: string[] = [];
process.on('unhandledRejection', (e) => unhandled.push(String(e)));
const open = (name: string, to: any = 'all') =>
  new SqliteStore({
    path: join(dir, name), modules: [ShopModuleDef], clock: Date.now,
    outgoing: { modules: [ContractModuleDef], routes: [route(ContractEvents.changed, to), route(ContractEvents.closed, to)] },
  });
const box = (store: any, next: any = { put: async () => {} }, logger: any = new MemoryLogger()) =>
  new StoredOutbox({ store, next, logger });
const sender = (stores: any[], feed: any, logger = new MemoryLogger()) =>
  new FeedSender({ app: 'shop', feed, stores, api: { defs: [ShopModuleDef] }, logger, clock: Date.now });
const outcome = (p: Promise<unknown>) => p.then(() => 'ok', (e) => `бросил: ${e}`);
const badLogger = { error() { throw new Error('логгер'); }, warn() {}, info() {}, debug() {} };

try {
  { // 1. Логгер бросает
    let next = 0;
    const count = { put: async () => void next++ };
    const failing = { ...pick(open('l.db')), commit: async () => { throw new Error('занят'); } };
    console.log('1а. негодный конверт + логгер бросил:', await outcome(box(open('l1.db'), count, badLogger).put([envelope(1, 1n as never), envelope(2)])), '| next:', next);
    next = 0;
    console.log('1б. файл не записан + логгер бросил:', await outcome(box(failing, count, badLogger).put([envelope(1)])), '| next:', next);
    const { promise, resolve } = Promise.withResolvers<void>();
    const b = box(failing, { put: () => promise }, badLogger);
    const all = [b.put([]), b.put([envelope(1)])].map(outcome);
    await Bun.sleep(20);
    console.log('1в. то же в очереди, unhandledRejection:', unhandled);
    resolve();
    await Promise.all(all);
  }
  for (const [name, feed] of [['SqliteFeed', new SqliteFeed({ path: join(dir, 'feed.db'), clock: Date.now })], ['MemoryFeed', new MemoryFeed({ clock: Date.now })]] as const) {
    // 2. То же событие и в базе, и в файле — одна партия
    const a = open(`a-${name}.db`), f = open(`f-${name}.db`);
    const b = box(f);
    for (const n of [1, 2, 3]) { await a.commit([], [envelope(n)]); await b.put([envelope(n)]); }
    const logger = new MemoryLogger();
    await sender([a, f], feed, logger).flush();
    const page = await feed.from('shop').read('school', null);
    console.log(`2. ${name}: база и файл:`, page.events.map((e: any) => e.envelope.eventId.slice(-2)).join(), await a.state(), await f.state(), 'лог', logger.records.length);
  }
  { // 3. Файл стёрли при живом процессе
    const s = open('gone.db');
    const logger = new MemoryLogger();
    const b = box(s, undefined, logger);
    await b.put([envelope(1)]);
    rmSync(join(dir, 'gone.db'));
    await b.put([envelope(2)]);
    console.log('3. файл стёрт: записей лога', logger.records.length, 'в очереди', (await s.pending(9)).length, 'файл есть', existsSync(join(dir, 'gone.db')));
  }
  { // 4. Время не число: база примет, прочесть не сможет
    for (const time of [Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
      const s = open(`t-${time}.db`);
      const logger = new MemoryLogger();
      const b = box(s, undefined, logger);
      await b.put([{ ...envelope(1), occurredAt: time }, envelope(2)]);
      console.log('4. occurredAt', time, '| лог', logger.records.map((r: any) => r.meta.reason), '| pending:', await s.pending(9).then((r: any) => r.length, (e: Error) => e.message));
    }
  }
  { // 5. next завис — встаёт всё приложение
    let n = 0;
    const b = box(open('hang.db'), { put: () => (n++ === 0 ? new Promise(() => {}) : Promise.resolve()) });
    void b.put([]);
    console.log('5. next завис, следующий put:', await Promise.race([outcome(b.put([envelope(1)])), Bun.sleep(500).then(() => 'ВИСИТ')]));
  }
  { // 6. Секрет во внутреннем событии
    try { new SqliteStore({ path: join(dir, 's.db'), modules: [kit.SecretModuleDef], clock: Date.now, outgoing: { modules: [], routes: [] } }); console.log('6. секрет: собрано'); }
    catch (e) { console.log('6. секрет:', String(e)); }
  }
  { // 7. Файл держат 6 с, операции идут одна за другой
    const s = open('slow.db'); const b = box(s);
    await b.put([envelope(1)]);
    const other = new Database(join(dir, 'slow.db')); other.run('BEGIN IMMEDIATE');
    const from = performance.now(); const took: number[] = [];
    for (const n of [2, 3]) { const t = performance.now(); await b.put([envelope(n)]); took.push(Math.round(performance.now() - t)); }
    const own = b.put([envelope(4)]); const t = performance.now();
    await b.put([]); took.push(Math.round(performance.now() - t)); await own;
    other.run('COMMIT'); other.close();
    console.log('7. занят: два своих put, затем чужой за своим, мс:', took.join(), 'всего', Math.round(performance.now() - from));
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
function pick(s: any) { return { modules: s.modules, outgoing: s.outgoing }; }
