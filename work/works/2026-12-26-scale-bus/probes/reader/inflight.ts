// Отметка отправлена до смерти издателя, а шина записала её позже (занятый файл, медленный диск): D с.
import { kit, MemoryFeed, maker, looper, fast, nap, fail, ok, dir, msgs } from './kit';
await Promise.all([0, 1, 4, 8].map(async (late) => {
  const w = kit.world(); const bus = new MemoryFeed({ clock: fast }); const pub = maker(bus); let run = ''; const send = bus.send.bind(bus);
  bus.send = (a: string, b: any) => { run = b.run; return send(a, b); };
  const file = kit.watched(`${dir}/in-${late}.json`); const spec = kit.publisher(undefined, file, { source: undefined });
  pub.up(); await nap(1500);
  const halt = new AbortController(); const reading = looper(w, spec, bus).run(halt.signal);
  while (!file.writes.length) await Bun.sleep(2);
  let n = 0, done = false;
  w.behaviour.set('first', async () => { n++;
    if (n === 3) { const was = run; pub.kill(); if (late) void nap(late * 1000).then(() => send('board', { run: was, events: [] })); void nap(12000).then(() => pub.up()); }
    if (n < 3 || !pub.serving) return fail(); done = true; return ok(); });
  pub.put(kit.added('X')); await nap(60000); halt.abort(); await reading;
  console.log(`запись отметки через ${late} с после смерти: ${done ? 'исполнена' : 'ПРОПУЩЕНА'}, попыток ${n}`);
}));
process.exit(0);
