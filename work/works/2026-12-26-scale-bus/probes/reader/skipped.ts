// Негодный конверт: место записано до сверки? SIGKILL в сверке и запуск заново — моделью: новый цикл над тем же файлом без close().
import { kit, looper, dir, msgs, fast } from './kit';
const w = kit.world(); const file = kit.watched(`${dir}/s.json`); await file.file.write({ cursor: null });
let at: unknown; let serve = true;
const src = { read: async (_: string, after: any) => ({ kind: 'page', events: (after?.seq ?? 0) < 2 ? [{ seq: (after?.seq ?? 0) + 1, envelope: after?.seq ? 'не конверт' : kit.added('раз') }] : [], next: { seq: Math.min((after?.seq ?? 0) + 1, 2), eventId: 'e' }, publisher: { run: 'a', mark: 1 } }) };
const spec = kit.publisher(src, file); const halt = new AbortController();
void looper(w, spec, undefined).run(halt.signal); await Bun.sleep(1500);
console.log('в файле через 30 с работы:', JSON.stringify(await file.file.read()));
void looper(w, spec, undefined).run(halt.signal); await Bun.sleep(1000);
console.log(msgs(w)); process.exit(0);
