// Издатель сам падает по кругу (неудачная выкатка) каждые P с, подъём 2 с; через 3 минуты исправлен.
import { kit, MemoryFeed, maker, looper, fast, nap, fail, ok, dir, msgs } from './kit';
await Promise.all([5, 14, 25, 50].map(async (p) => {
  const w = kit.world(); const bus = new MemoryFeed({ clock: fast }); const pub = maker(bus);
  const file = kit.watched(`${dir}/loop-${p}.json`); const spec = kit.publisher(undefined, file, { source: undefined });
  pub.up(); await nap(1500);
  const halt = new AbortController(); const run = looper(w, spec, bus).run(halt.signal);
  while (!file.writes.length) await Bun.sleep(2);
  // Реакции отвечает лишь исправленный издатель: сломанный отказывает временно.
  let good = false, n = 0; const done: string[] = [];
  w.behaviour.set('first', async (e: any) => { n++; if (!good || !pub.serving) return fail(); done.push(e.payload.title); return ok(); });
  pub.put(kit.added('X'), kit.added('Y'));
  for (let t = 0; t < 180; t += p + 2) { await nap(p * 1000); pub.kill(); await nap(2000); pub.up(); }
  good = true; await nap(60000); halt.abort(); await run;
  console.log(`падает каждые ${p} с: исполнены [${done}], попыток ${n}, пропусков ${msgs(w).filter((m: string) => m.includes('пропущ')).length}`);
}));
process.exit(0);
