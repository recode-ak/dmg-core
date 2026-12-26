// Издатель убит в первой попытке, поднялся через 12 с; порт открыл позже первой отметки на N с.
import { kit, MemoryFeed, maker, looper, fast, nap, fail, ok, dir, msgs } from './kit';
await Promise.all([0, 1, 4, 8].map(async (late) => {
  const w = kit.world(); const bus = new MemoryFeed({ clock: fast }); const pub = maker(bus);
  const file = kit.watched(`${dir}/late-${late}.json`); const spec = kit.publisher(undefined, file, { source: undefined });
  pub.up(); await nap(1500);
  const halt = new AbortController(); const run = looper(w, spec, bus).run(halt.signal);
  while (!file.writes.length) await Bun.sleep(2);
  let n = 0, done = false;
  w.behaviour.set('first', async () => { n++; if (n === 1) { pub.kill(); void nap(12000).then(() => pub.up(late * 1000)); } if (!pub.serving) return fail(); done = true; return ok(); });
  pub.put(kit.added('X'));
  await nap(60000); halt.abort(); await run;
  console.log(`порт через ${late} с после отметки: ${done ? 'исполнена' : 'ПРОПУЩЕНА'}, попыток ${n}`, msgs(w));
}));
process.exit(0);
