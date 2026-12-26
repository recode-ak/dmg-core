// Реакция каждый раз роняет издателя; его поднимают через S с. Две минуты.
import { kit, MemoryFeed, maker, looper, fast, nap, fail, ok, dir, msgs } from './kit';
await Promise.all([3, 45].map(async (s) => {
  const w = kit.world(); const bus = new MemoryFeed({ clock: fast }); const pub = maker(bus);
  const file = kit.watched(`${dir}/poison-${s}.json`); const spec = kit.publisher(undefined, file, { source: undefined });
  pub.up(); await nap(1500);
  const halt = new AbortController(); const run = looper(w, spec, bus).run(halt.signal);
  while (!file.writes.length) await Bun.sleep(2);
  await nap(5000); const resync0 = spec.resyncs.count; let n = 0;
  w.behaviour.set('first', async (e: any) => { if (e.payload.title !== 'X') return ok(); n++; if (pub.alive) { pub.kill(); void nap(s * 1000).then(() => pub.up()); } return fail(); });
  pub.put(kit.added('X')); await nap(100); pub.put(kit.added('Y'));
  await nap(240000);
  console.log(`подъём ${s} с, 4 минуты: попыток ${n}, запусков издателя ${pub.runs}, Y дошёл: ${w.calls.includes('wide:Y')}, сверок после начала ${spec.resyncs.count - resync0}, лог:`, msgs(w));
  halt.abort(); await run;
}));
process.exit(0);
