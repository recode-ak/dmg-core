// Ревью Ф2а: границы порта шины. bun edges.ts (из корня копии)
import { Database } from 'bun:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryFeed } from '../../../../../src/app/feed/memory-feed';
import { SqliteFeed } from '../../../../../src/app/sqlite/sqlite-feed';
import { SqliteStore } from '../../../../../src/app/sqlite/sqlite-store';
import { MemoryLogger } from '../../../../../src/testing/memory-logger';

const dir = mkdtempSync(join(tmpdir(), 'feed-edges-'));
const T = Date.UTC(2026, 11, 26);
const env = (id: string, more: object = {}): any => ({
  name: 'a.b.c', payload: { id }, eventId: id, occurredAt: T, aggregateId: 'x',
  cause: { kind: 'job', job: 'j', runId: 'r' }, correlationId: 'c', ...more,
});
const ev = (from: string, id: string, to: any = 'all', more = {}) => ({ from, envelope: env(id, more), to });
const show = async (label: string, call: () => Promise<unknown>) => {
  const t = performance.now();
  let out: string;
  try { out = JSON.stringify(await call()); } catch (e: any) { out = `${e.name}/${e.code ?? e.kind ?? ''}: ${e.message}`; }
  console.log(`${label} → ${out?.slice(0, 260)} (${(performance.now() - t).toFixed(0)} мс)`);
};
let n = 0;
const open = (clock: () => number, logger = new MemoryLogger(), path = join(dir, `${++n}.db`)) =>
  ({ feed: new SqliteFeed({ path, clock, logger }), logger, path });

console.log('\n1. часы назад на час, издатель отметился и убит');
{
  let now = T;
  const { feed } = open(() => now);
  await feed.send('p', { run: 'r1', events: [ev('p', 'e1')] });
  now -= 3600_000;
  await feed.send('p', { run: 'r1', events: [] }); // последняя отметка — уже по новым часам
  for (const min of [1, 30, 59, 61]) {
    now = T - 3600_000 + min * 60_000;
    await show(`   через ${min} мин`, () => feed.from('p').read('q'));
  }
}
console.log('\n2. чужое чтение файла (копия) держит SHARED 3 с; отметка читателя устарела / свежа');
{
  let now = T;
  const { feed, path } = open(() => now);
  await feed.send('p', { run: 'r1', events: [ev('p', 'e1')] });
  await feed.from('p').read('q');
  const hold = (begin: string) => {
    const db = new Database(path);
    db.run(begin);
    db.query('SELECT count(*) FROM events').get();
    return () => { db.run('ROLLBACK'); db.close(); };
  };
  for (const begin of ['BEGIN', 'BEGIN IMMEDIATE']) {
    const release = hold(begin);
    await show(`   ${begin}: свежая`, () => feed.from('p').read('q', null));
    now += 60_000;
    await Promise.resolve();
    // издатель жив: 60 с прошли, но проверим отказ до «молчит»
    await show(`   ${begin}: устарела`, () => feed.from('p').read('q', null));
    release();
    await feed.send('p', { run: 'r1', events: [] });
    await show(`   ${begin}: отпущен`, () => feed.from('p').read('q', null));
  }
}
console.log('\n3. eventId, занятый другим издателем');
{
  const { feed, logger } = open(() => T);
  await feed.send('a', { run: 'r', events: [ev('a', 'same')] });
  await show('   ответ b', () => feed.send('b', { run: 'r', events: [ev('b', 'same')] }));
  await show('   читаем b', () => feed.from('b').read('q', null));
  console.log('   лог', logger.records.length);
}
console.log('\n4. принято шиной, но читателю — не конверт');
{
  const { feed } = open(() => T);
  await show('   payload undefined, occurredAt Infinity', () => feed.send('p', { run: 'r', events: [
    ev('p', 'e1', 'all', { payload: undefined }), ev('p', 'e2', 'all', { occurredAt: Infinity })] }));
  const page: any = await feed.from('p').read('q', null);
  const { EnvelopeSchema } = await import('../../../../../src/app/feed/envelope-schema');
  const v = await import('valibot');
  for (const e of page.events) console.log('   ', JSON.stringify(e.envelope).slice(0, 80), 'годен:', v.safeParse(EnvelopeSchema, e.envelope).success);
}
console.log('\n5. файл базы модуля вместо feed.db');
{
  const path = join(dir, 'tasks.db');
  const { TodoModuleDef } = await import('../../../../../src/testing/example').catch(() => ({}) as any);
  try {
    const store: any = new SqliteStore({ path, modules: [TodoModuleDef], clock: () => T } as any);
    await store.commit([], []).catch((e: any) => console.log('   commit', e.message));
    await store.state?.();
  } catch (e: any) { console.log('   store:', e.message); }
  const db = new Database(path, { create: true });
  console.log('   user_version', db.query('PRAGMA user_version').get(), db.query("SELECT name FROM sqlite_master WHERE type='table'").all());
  db.close();
  await show('   send', () => open(() => T, undefined, path).feed.send('p', { run: 'r', events: [] }));
}
console.log('\n6. партия не той формы (как придёт с провода)');
{
  const { feed } = open(() => T);
  const m = new MemoryFeed({ clock: () => T });
  for (const [name, b] of [['events нет', { run: 'r' }], ['events: [null]', { run: 'r', events: [null] }], ['bye: "да"', { run: 'r', events: [], bye: 'да' }], ['bye: 1', { run: 'r', events: [], bye: 1 }]] as any) {
    await show(`   sqlite ${name}`, () => feed.send('p', b));
    await show(`   memory ${name}`, () => m.send('p', b));
  }
  await show('   sqlite читаем p', () => feed.from('p').read('q'));
  await show('   memory читаем p', () => m.from('p').read('q'));
}
console.log('\n7. встроенный отправитель: первое чтение, событие самому читателю');
{
  const logger = new MemoryLogger();
  const feed = new MemoryFeed({ clock: () => T, logger });
  feed.attach('p', { flush: async () => { await feed.send('p', { run: 'r', events: [ev('p', 'e1', { app: 'q' })] }); } });
  await show('   страница', () => feed.from('p').read('q', null));
  console.log('   лог', logger.records.map((r) => r.message));
}
console.log('\n8. ответ потерян: та же партия с прощанием ещё раз; перезапуск шины');
{
  const { feed, path, logger } = open(() => T);
  const b = { run: 'r', events: [ev('p', 'e1'), ev('p', 'bad', 'кому')], bye: true as const };
  await show('   раз', () => feed.send('p', b));
  const again = open(() => T, logger, path).feed;
  await show('   два', () => again.send('p', b));
  await show('   чтение', () => again.from('p').read('q', null));
  await show('   новый запуск', () => again.send('p', { run: 'r2', events: [ev('p', 'e2')] }));
  await show('   чтение', () => again.from('p').read('q', null));
}
console.log('\n9. часы ушли назад на 40 дней и вернулись');
{
  let now = T;
  const { feed } = open(() => now);
  await feed.send('p', { run: 'r', events: [ev('p', 'e1')] });
  const c: any = await feed.from('p').read('q');
  await feed.send('p', { run: 'r', events: [ev('p', 'e2')] });
  now = T - 40 * 86400_000;
  await feed.send('a', { run: 'r', events: [ev('a', 'e3')] });
  now = T + 1000;
  await feed.send('p', { run: 'r', events: [ev('p', 'e4')] });
  await show('   с места e1', () => feed.from('p').read('q', c.next));
}
