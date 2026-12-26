// Перерыв начался шиной, а продолжился издателем: что в логе.
import { kit, FeedError, looper, dir, msgs, nap, fast } from './kit';
const w = kit.world(); let why = 'нет ответа';
const spec = kit.publisher({ read: async () => { throw new FeedError('unavailable', why); } }, kit.watched(`${dir}/r.json`));
const halt = new AbortController(); const run = looper(w, spec, undefined).run(halt.signal);
await nap(25000); why = 'остановлен'; await nap(60000); console.log(msgs(w)); halt.abort(); await run; process.exit(0);
