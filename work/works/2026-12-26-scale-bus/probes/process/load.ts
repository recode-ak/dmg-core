// Запуск: REPO=<клон> timeout 90 bun load.ts — /health рядом с потоком партий, запрос без Host, странные ответы списка.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repo = process.env.REPO ?? join(import.meta.dir, '../../../../..');
const { HttpFeed } = await import(join(repo, 'src/app/feed/http-feed.ts'));
const root = mkdtempSync(join(tmpdir(), 'feed-load-'));
const procs: Bun.Subprocess[] = [];
let n = 0;
async function up(...rest: string[]) {
  const d = join(root, `d${++n}`);
  mkdirSync(d);
  const t = performance.now();
  const p = Bun.spawn(['bun', join(repo, 'src/cli/main.ts'), 'feed', '--data', d, '--port', '0', ...rest], {
    stdout: 'pipe', stderr: 'pipe', timeout: 60_000, killSignal: 'SIGKILL',
  });
  procs.push(p);
  let log = '';
  for await (const c of p.stdout.values({ preventCancel: true })) {
    log += new TextDecoder().decode(c);
    const url = /слушает (http:\S+) /.exec(log)?.[1];
    if (url) return { p, url, d, ms: Math.round(performance.now() - t) };
  }
  throw new Error(await new Response(p.stderr).text());
}
const down = async (b: { p: Bun.Subprocess<'ignore', 'pipe', 'pipe'> | any }) => {
  b.p.kill('SIGTERM'); await b.p.exited;
  return (await new Response(b.p.stderr).text()).trim();
};
const batch = (i: string) => ({ run: 'r', events: [{ from: 'shop', to: 'all', envelope: { name: 'a.b.c', payload: { t: 'x'.repeat(500) }, eventId: i, occurredAt: Date.now(), aggregateId: 'a', cause: { kind: 'request', requestId: 'r' }, correlationId: 'c' } }] });
const quant = (a: number[]) => { a.sort((x, y) => x - y); return `n=${a.length} p50=${a[a.length >> 1]?.toFixed(1)} p99=${a[Math.floor(a.length * 0.99)]?.toFixed(1)} max=${a.at(-1)?.toFixed(1)}`; };
try {
  const b = await up();
  const feed = new HttpFeed({ url: b.url });
  for (const askers of [0, 1, 8]) {
    const until = performance.now() + 6000; const sent: number[] = []; const asked: number[] = []; let bad = 0;
    await Promise.all([
      (async () => { while (performance.now() < until) { const t = performance.now(); await feed.send('shop', batch(crypto.randomUUID())); sent.push(performance.now() - t); } })(),
      ...Array.from({ length: askers }, async () => { while (performance.now() < until) { const t = performance.now(); const r = await fetch(`${b.url}/health`); if (r.status !== 200) bad++; await r.text(); asked.push(performance.now() - t); } }),
    ]);
    console.log(`поток партий, спрашивающих /health ${askers}: партии ${quant(sent)}; health ${asked.length ? quant(asked) : '-'}; не 200: ${bad}`);
  }
  for (const [k, text] of [['HTTP/1.0 без Host', 'GET /health HTTP/1.0\r\n\r\n'], ['HTTP/1.1 без Host', 'GET /health HTTP/1.1\r\n\r\n'], ['негодный Host', 'GET /health HTTP/1.1\r\nhost: a b\r\n\r\n']] as const) {
    let got = '';
    const s = await Bun.connect({ hostname: '127.0.0.1', port: Number(new URL(b.url).port), socket: { data(_, d) { got += d.toString(); } } });
    s.write(text); await Bun.sleep(300); s.end();
    console.log(`${k}: ${got.split('\r\n')[0]}, ${got.length} знаков, путь к коду внутри: ${got.includes('feed-command')}, base64: ${/[A-Za-z0-9+/]{200,}/.test(got)}`);
  }
  await down(b);
  const page = (body: string, init?: ResponseInit) => () => new Response(body, init);
  const ok = (value: unknown) => page(JSON.stringify({ ok: true, value }));
  for (const [k, answer] of Object.entries({
    'пустой список': ok({ apps: [] }),
    'имена с пробелом и повтором': ok({ apps: [{ name: ' a ' }, { name: 'a' }, { name: 'a' }] }),
    '6 МБ': ok({ apps: [{ name: 'x'.repeat(6e6) }] }),
    'редирект': page('', { status: 302, headers: { location: 'http://127.0.0.1:1/' } }),
    'нет операции': page(JSON.stringify({ ok: false, error: { code: 'OPERATION_NOT_FOUND', kind: 'not_found' } })),
    'OK со статусом 500': page(JSON.stringify({ ok: true, value: { apps: [{ name: 'a' }] } }), { status: 500 }),
    'тело по капле': () => new Response(new ReadableStream({ async pull(c) { await Bun.sleep(200); c.enqueue(' '); } })),
  })) {
    const svc = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 60, fetch: answer });
    const x = await up('--apps', `http://127.0.0.1:${svc.port}`);
    const copy = join(x.d, 'apps.json');
    console.log(`список «${k}»: запуск ${x.ms} мс, копия ${existsSync(copy) ? readFileSync(copy, 'utf8').replace(/\s+/g, ' ').slice(0, 60) : 'нет'}, лог: ${await down(x)}`);
    await svc.stop(true);
  }
  const x = await up('--apps', 'http://127.0.0.1:1');
  console.log(`список «нет связи»: ${await down(x)}`);
} finally {
  for (const p of procs) p.kill('SIGKILL');
  rmSync(root, { recursive: true, force: true });
}
process.exit(0);
