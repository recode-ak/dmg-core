// Кто кого держит: база, что не отмечается, — остальные базы; одна нечитаемая
// база — чтение встроенной шины; база без outgoing — проверка объявления.
// REPO=<клон> bun hold.ts — секунды.
import { Database } from 'bun:sqlite';
import { join } from 'node:path';
import { AT, base, changed, counted, dir, MemoryFeed, MemoryLogger, sender, statuses } from './lib';

const many = (prefix: string, n: number, at: number) =>
  Array.from({ length: n }, (_, i) => changed(`${prefix}${i}`, at + i));
const stuck = (store: any) => ({
  modules: store.modules, outgoing: store.outgoing,
  pending: (n: number) => store.pending(n),
  mark: async () => { throw new Error('attempt to write a readonly database'); },
});
const count = (name: string, status: string) => statuses(name).split(' ').filter((s) => s.endsWith(`:${status}`)).length;

for (const held of [120, 60]) {
  const [a, b] = [`a${held}.db`, `b${held}.db`];
  await base(a).commit([], many('a', held, AT));
  await base(b).commit([], many('b', 200, AT + 1000));
  const { feed, batches } = counted();
  // downMs 10 с заменён на 20 мс: считаем шаги, а не время.
  const at = sender(feed, [stuck(base(a)), base(b)], {}, { pollMs: 5, markMs: 60_000, downMs: 20 });
  at.start();
  const until = performance.now() + 5000;
  while (batches.length < 20 && performance.now() < until) await Bun.sleep(1);
  await at.stop();
  const work = batches.filter((x) => x.length > 0);
  const last = work.findIndex((_, i) => work.slice(0, i + 1).flat().filter((id) => id.startsWith('b')).length >= 200);
  console.log(`1. не отмечается база с ${held} ранними: за ${work.length} шагов из 200 событий соседа отдано ${count(b, 'sent')}` +
    (last < 0 ? ' — не уходит ничего' : `; все — на шаге ${last + 1}, между шагами 10 с`));
}

{
  await base('x.db').commit([], [changed('x1')]);
  await base('y.db').commit([], [changed('y1')]);
  const db = new Database(join(dir, 'x.db'));
  db.run("UPDATE dmg_event SET envelope = 'x'");
  db.close();
  const memory = new MemoryFeed({ clock: Date.now });
  const at = sender(memory, [base('x.db'), base('y.db')]);
  memory.attach('shop', at);
  const read = () => memory.from('shop').read('school', null).then(
    (p: any) => `событий ${p.events.length}`, (e: Error) => `${e.name}: ${e.message}`);
  console.log(`2. встроенная шина, одна база не читается: чтение соседа — ${await read()}; второй раз — ${await read()}; y: ${statuses('y.db')}`);
  const free = new MemoryFeed({ clock: Date.now });
  const loop = sender(free, [base('x.db'), base('z.db')]);
  await base('z.db').commit([], [changed('z1')]);
  loop.start();
  await Bun.sleep(200);
  const page = await free.from('shop').read('school', null);
  console.log(`   та же поломка, отправитель циклом: событий ${page.events.length}`);
  await loop.stop();
}

{
  const plain = base('plain.db', { outgoing: undefined });
  let said = 'принято';
  try { sender(new MemoryFeed({ clock: Date.now }), [base('full.db'), plain]); } catch (e) { said = (e as Error).message; }
  await plain.commit([], [changed('p1')]);
  console.log(`3. вторая база того же модуля без outgoing: ${said}; событие в ней — ${statuses('plain.db')}`);
}

{
  // Маршрут 'f…' — никому; новое такое событие приходит перед каждым шагом.
  const { outgoing } = base('f.db');
  const routes = outgoing.routes.map((r: any) => ({ ...r, to: (e: any) => (e.eventId.startsWith('f') ? null : 'all') }));
  const store = base('f.db', { outgoing: { ...outgoing, routes } });
  await store.commit([], [changed('g')]);
  const flaky = { ...stuck(store), mark: async (m: any[]) => { if (m.some((x) => x.status === 'sent')) throw new Error('database is locked'); return store.mark(m); } };
  for (const steady of [false, true]) {
    const logger = new MemoryLogger();
    const at = sender(new MemoryFeed({ clock: Date.now }), [flaky], { logger }, { pollMs: 5, markMs: 60_000, downMs: 20 });
    at.start();
    for (let i = 0; i < 5; i++) { if (steady) await store.commit([], [changed(`f${i}`)]); await Bun.sleep(40); }
    await at.stop();
    console.log(`4. own отмечается, sent — нет; новые own ${steady ? 'перед каждым шагом' : 'не приходят'}: записей ${logger.records.length} (${logger.records.map((r: any) => r.level).join(' ')})`);
  }
}

{
  // Настоящее приложение: полный учебный состав, шлёт только todo.
  const { ExampleAppDef } = await import(join(process.env.REPO!, 'src/testing/example/platform/domain/example.app.ts'));
  let said = 'принято';
  try { sender(new MemoryFeed({ clock: Date.now }), [], { api: { defs: ExampleAppDef.modules } }); } catch (e) { said = (e as Error).message; }
  console.log(`5. учебное приложение (users и todo в одном процессе, отдавать нечего): ${said}`);
}
