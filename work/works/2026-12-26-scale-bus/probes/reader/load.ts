// Один издатель, шина SqliteFeed; его убивают/останавливают наугад, читателя перезапускают.
// Реакция first ходит к board: попытка годна, только если издатель жив от начала до конца.
import { kit, MemoryFeed, SqliteFeed, maker, looper, fast, nap, fail, ok, dir, msgs, MemoryLogger } from './kit';
let seed = Number(process.argv[2] ?? 1); const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const w = kit.world({ people: true }); let bus: any = new SqliteFeed({ path: `${dir}/feed.db`, clock: fast, logger: new MemoryLogger() });
const pub = maker(bus); const file = kit.watched(`${dir}/l.json`); const spec = kit.publisher(undefined, file, { source: undefined });
pub.up(); await nap(1500);
let halt = new AbortController(); let run = looper(w, spec, bus).run(halt.signal); while (!file.writes.length) await Bun.sleep(2);
const done: string[] = []; let tries = 0;
w.behaviour.set('first', async (e: any) => { tries++; const r = pub.cut; if (!pub.serving) return fail(); await nap(300 + rnd() * 1500); if (!pub.serving || pub.cut !== r) return fail(); done.push(e.payload.title); return ok(); });
const want: string[] = []; const end = Date.now() + 40000; let i = 0, kills = 0, restarts = 0;
const feeder = (async () => { while (Date.now() < end) { const t = String(i++); want.push(t); pub.put(kit.added(t)); await nap(4000 + rnd() * 8000); } })();
const killer = (async () => { while (Date.now() < end) { await nap(4000 + rnd() * 40000); kills++; if (rnd() < 0.3) await pub.stop(); else pub.kill(); await nap(rnd() < 0.2 ? 45000 : 1000 + rnd() * 12000); pub.up(); } })();
const again = (async () => { while (Date.now() < end) { await nap(30000 + rnd() * 60000); halt.abort(); await run; restarts++; halt = new AbortController(); run = looper(w, spec, bus).run(halt.signal); } })();
await Promise.all([feeder, killer, again]);
const last = Date.now() + 12000; while (Date.now() < last && !w.calls.includes(`wide:${want.at(-1)}`)) await Bun.sleep(20);
halt.abort(); await run;
const lost = want.filter((t) => !done.includes(t)); const extra = done.length - new Set(done).size; const wide = w.calls.filter((c: string) => c.startsWith('wide:')).map((c: string) => Number(c.slice(5)));
console.log(`событий ${want.length}, попыток ${tries}, убит ${kills}, читатель перезапущен ${restarts}; не исполнено [${lost}], повторов first ${extra}, wide ${wide.length}, порядок ${wide.every((x, j) => j === 0 || x > wide[j - 1])}, пропусков в логе ${msgs(w).filter((m: string) => m.includes('пропущ')).length}`);
process.exit(0);
