// Реакция переспрашивает издателя, а с ним что-то случилось. RULE=form|strict|none.
// bun run.ts <ускорение> [часть имени случая]
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FeedReader } from '../../../../../src/app/feed/feed-reader';
import { added, BoardModuleDef, world } from '../../../../../src/app/feed/feed-reader.test-kit';
import { FeedSourceError } from '../../../../../src/app/feed/feed-source-error';
import { MemoryEventFeed } from '../../../../../src/app/feed/memory-event-feed';
import { JsonFile } from '../../../../../src/app/storage/json-file';
import { ok } from '../../../../../src/kernel/result/result';

const speed = Number(process.argv[2] ?? 5);
const only = process.argv[3] ?? '';
const real = globalThis.setTimeout;
globalThis.setTimeout = ((f: () => void, ms = 0, ...a: unknown[]) => real(f, ms >= 1000 ? ms / speed : ms, ...a)) as typeof setTimeout;
const nap = (ms: number) => new Promise<void>((r) => real(r, ms / speed));
const HERE = import.meta.dir;
const temporary = { ok: false, error: { code: 'REMOTE', kind: 'internal' } } as never;

type At = {
  kill(signal?: 'SIGKILL' | 'SIGTERM'): Promise<void>; up(): Promise<void>; toMark(ms: number): Promise<void>;
  fresh(): Promise<void>; attempts(): number;
};
type Case = { name: string; want: 'исполнена' | 'пропущена'; sick?: boolean; conflict?: boolean; before?: (at: At) => Promise<void>; first?: (at: At) => Promise<void>; other?: (at: At, attempt: number) => Promise<void> };
const down = (signal: 'SIGKILL' | 'SIGTERM', ms: number) => async (at: At) => { await at.kill(signal); void nap(ms).then(() => at.up()); };
const cases: Case[] = [
  { name: 'жив, реакция здорова', want: 'исполнена' },
  { name: 'жив, реакция больна', want: 'пропущена', sick: true },
  ...[3, 12, 100].map((s): Case => ({ name: `остановлен, лежит ${s} с`, want: 'исполнена', first: down('SIGTERM', s * 1000) })),
  ...[1, 3, 7, 12, 20, 29, 32, 100].map((s): Case => ({ name: `убит, лежит ${s} с`, want: 'исполнена', first: down('SIGKILL', s * 1000) })),
  // Убит за миг до новой отметки и сразу после неё: место внутри десяти секунд.
  ...[300, 5000, 9700].flatMap((ms) => [5, 12].map((s): Case => ({ name: `убит через ${ms} мс после отметки, лежит ${s} с`, want: 'исполнена',
    first: async (at) => { await at.toMark(ms); await down('SIGKILL', s * 1000)(at); } }))),
  // Первый отказ — свой, при живом издателе; он отметился и убит перед последней попыткой.
  { name: 'первый отказ — конфликт версии, отметился, убит перед последней', want: 'исполнена', conflict: true,
    other: async (at, n) => { if (n === 3) { await at.fresh(); await down('SIGKILL', 12_000)(at); } } },
  { name: 'убит дважды подряд, по 12 с', want: 'исполнена', first: down('SIGKILL', 12_000),
    other: async (at, n) => { if (n === 4) await down('SIGKILL', 12_000)(at); } },
];

async function run(one: Case): Promise<string> {
  // Шина: журнал в памяти и отметки; молчание — 30 с.
  let sign: { run: string; mark: number } | undefined; let at = 0; let bye = false;
  const bus = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async (request) => {
    const said = (await request.json()) as { run: string; bye: boolean };
    if (said.bye) { if (said.run === sign?.run) bye = true; return new Response(); }
    sign = { run: said.run, mark: (sign?.mark ?? 0) + 1 }; at = performance.now(); bye = false;
    return new Response();
  } });
  const w = world();
  const feed = new MemoryEventFeed(w.app.clock);
  const source = { read: async (app: string, after?: never) => {
    if (sign === undefined || bye || performance.now() - at > 30_000 / speed) throw new FeedSourceError('unavailable', 'издатель молчит');
    return { ...(await feed.read(app, after)), publisher: sign };
  } };
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
  const port = probe.port; await probe.stop(true);
  let child: Bun.Subprocess<'ignore', 'pipe', 'inherit'> | undefined;
  let over = false;
  const up = async () => {
    if (over) return;
    child = Bun.spawn(['bun', `${HERE}/publisher.ts`, String(port), `http://127.0.0.1:${bus.port}`, String(speed)], { stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' });
    await child.stdout.getReader().read();
  };
  let attempts = 0;
  const control: At = {
    up, attempts: () => attempts,
    kill: async (signal = 'SIGKILL') => { child?.kill(signal); await child?.exited; },
    toMark: async (ms) => { await control.fresh(); await nap(ms); },
    fresh: async () => { const was = sign?.mark; while (sign?.mark === was) await Bun.sleep(1); },
  };
  await up();
  while (sign === undefined) await Bun.sleep(5);
  let done: string | undefined; const began: { t: number } = { t: 0 };
  w.behaviour.set('first', async () => {
    attempts += 1; const n = attempts;
    if (n === 1) { began.t = performance.now(); await one.first?.(control); }
    else await one.other?.(control, n);
    // Свой отказ при живом издателе: две первые попытки.
    if (one.conflict && n < 3) return temporary;
    if (one.sick) return temporary;
    const answer = await fetch(`http://127.0.0.1:${port}`, { keepalive: false, signal: AbortSignal.timeout(3000) }).catch(() => undefined);
    if (!answer?.ok) return temporary;
    done = 'исполнена';
    return ok() as never;
  });
  let resyncs = 0;
  const reader = new FeedReader({ app: 'читатель', api: w.api, context: w.app, publishers: [{
    name: 'board', modules: [BoardModuleDef], source, progress: new JsonFile(join(mkdtempSync(join(tmpdir(), 'alive-')), 'b.json')),
    resync: async () => { resyncs += 1; return ok(); } }] });
  reader.start();
  await nap(3000);
  await feed.append([{ envelope: added('X'), to: 'all' }, { envelope: added('Y'), to: 'all' }]);
  const limit = performance.now() + 170_000 / speed;
  // Y доходит до «second»: X позади, исполнена или пропущена.
  while (!w.calls.includes('second:X') && performance.now() < limit) await Bun.sleep(10);
  over = true;
  const seconds = ((performance.now() - began.t) / 1000 * speed).toFixed(1);
  const got = done ?? (w.calls.includes('second:X') ? 'пропущена' : 'не дождались');
  void reader.stop(); child?.kill('SIGKILL'); await bus.stop(true);
  return `${got === one.want ? 'да ' : 'НЕТ'} ${one.name}: ${got}, попыток ${attempts}, через ${seconds} с, сверок ${resyncs}`;
}
const chosen = cases.filter((c) => c.name.includes(only));
const lines = await Promise.all(chosen.map(run));
console.log(`RULE=${process.env.RULE ?? 'strict'} ускорение ${speed}`);
console.log(lines.join('\n'));
process.exit(0);
