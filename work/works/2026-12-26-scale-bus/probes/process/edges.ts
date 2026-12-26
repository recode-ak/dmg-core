// Запуск: REPO=<клон> timeout 100 bun edges.ts — шина процессом на краях: соединения, сигналы, запросы, файл.
import { Database } from 'bun:sqlite';
import { mkdtempSync, mkdirSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repo = process.env.REPO ?? join(import.meta.dir, '../../../../..');
const { HttpFeed } = await import(join(repo, 'src/app/feed/http-feed.ts'));
const root = mkdtempSync(join(tmpdir(), 'feed-edges-'));
const procs: Bun.Subprocess[] = [];
const say = (title: string, value: unknown) =>
  console.log(`${title}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
let n = 0;
const dir = () => {
  const d = join(root, `d${++n}`);
  mkdirSync(d);
  return d;
};
function spawn(...args: string[]) {
  const p = Bun.spawn(['bun', join(repo, 'src/cli/main.ts'), 'feed', ...args], {
    cwd: root, stdout: 'pipe', stderr: 'pipe', timeout: 60_000, killSignal: 'SIGKILL',
  });
  procs.push(p);
  return p;
}
async function up(d: string, port = '0', ...rest: string[]) {
  const t = performance.now();
  const p = spawn('--data', d, '--port', port, ...rest);
  let log = '';
  for await (const c of p.stdout.values({ preventCancel: true })) {
    log += new TextDecoder().decode(c);
    const url = /слушает (http:\S+) /.exec(log)?.[1];
    if (url) return { p, url, log, ms: Math.round(performance.now() - t) };
  }
  throw new Error(`не поднялась (${await p.exited}): ${await new Response(p.stderr).text()}`);
}
const ended = async (p: Bun.Subprocess, t: number) => ({
  code: await p.exited, signal: p.signalCode, ms: Math.round(performance.now() - t),
});
const event = (i: string, to: unknown = 'all') => ({
  from: 'shop', to,
  envelope: { name: 'a.b.c', payload: {}, eventId: i, occurredAt: Date.now(), aggregateId: 'a', cause: { kind: 'request', requestId: 'r' }, correlationId: 'c' },
});
async function raw(url: string, text: string, wait = 500) {
  let got = '';
  let closed = false;
  const s = await Bun.connect({ hostname: '127.0.0.1', port: Number(new URL(url).port), socket: {
    data(_, d) { got += d.toString(); }, close() { closed = true; }, error() {},
  } });
  if (text) s.write(text);
  await Bun.sleep(wait);
  return { got: () => got, closed: () => closed, s };
}
const job = async (title: string, f: () => Promise<unknown>) => {
  try { say(title, await f()); } catch (e) { say(title, `ИСКЛЮЧЕНИЕ ${e}`); }
};
try {
  await job('1. остановка при пустом открытом соединении', async () => {
    const b = await up(dir());
    await raw(b.url, '', 50);
    const t = performance.now(); b.p.kill('SIGTERM');
    return ended(b.p, t);
  });
  await job('2. остановка при keep-alive после ответа', async () => {
    const b = await up(dir());
    const r = await raw(b.url, 'GET /health HTTP/1.1\r\nhost: x\r\n\r\n', 200);
    const t = performance.now(); b.p.kill('SIGTERM');
    return { ...(await ended(b.p, t)), ответ: r.got().slice(0, 15) };
  });
  await job('3. сигнал, пока ждём список (сервис молчит, копии нет)', async () => {
    const svc = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Promise<Response>(() => {}) });
    const d = dir();
    const p = spawn('--data', d, '--port', '0', '--apps', `http://127.0.0.1:${svc.port}`);
    while (!existsSync(join(d, 'feed.lock'))) await Bun.sleep(10);
    await Bun.sleep(300);
    const t = performance.now(); p.kill('SIGTERM');
    const r = await ended(p, t);
    const b = await up(d, '0', '--apps', `http://127.0.0.1:${svc.port}`);
    await svc.stop(true);
    return { r, файлы: readdirSync(d), 'запуск при молчащем сервисе, мс': b.ms, лог: b.log };
  });
  await job('4. сигнал сразу после первой записи лога, 10 раз', async () => {
    const d = dir(); const out: unknown[] = [];
    for (let i = 0; i < 10; i++) {
      const b = await up(d); const t = performance.now(); b.p.kill('SIGTERM');
      const r = await ended(b.p, t); out.push(`${r.code}/${r.ms}`);
    }
    return out;
  });
  await job('5. тот же порт сразу после SIGKILL под запросами, 5 раз', async () => {
    const d = dir(); let port = '0'; const out: number[] = [];
    for (let i = 0; i < 5; i++) {
      const b = await up(d, port); port = new URL(b.url).port; out.push(b.ms);
      await new HttpFeed({ url: b.url }).send('shop', { run: 'r', events: [event(`k${i}`)] });
      await fetch(`${b.url}/health`);
      b.p.kill('SIGKILL'); await b.p.exited;
    }
    return out;
  });
  await job('6. запуск, пока файл держит читатель (VACUUM INTO)', async () => {
    const d = dir(); const b = await up(d); b.p.kill('SIGTERM'); await b.p.exited;
    const db = new Database(join(d, 'feed.db')); db.run('BEGIN'); db.query('SELECT count(*) FROM events').get();
    const t = performance.now(); const p = spawn('--data', d, '--port', '0');
    const r = await ended(p, t); const err = await new Response(p.stderr).text();
    db.run('COMMIT'); db.close();
    return { r, err };
  });
  await job('7. работа, пока файл держит читатель', async () => {
    const d = dir(); const b = await up(d); const feed = new HttpFeed({ url: b.url });
    await feed.send('shop', { run: 'r', events: [event('e0')] });
    const db = new Database(join(d, 'feed.db')); db.run('BEGIN'); db.query('SELECT count(*) FROM events').get();
    const t = performance.now();
    const [h, s, r] = await Promise.all([
      fetch(`${b.url}/health`).then(async (x) => [x.status, await x.text(), Math.round(performance.now() - t)]),
      feed.send('shop', { run: 'r', events: [event('e1')] }).then(() => 'принята', (e: unknown) => `${e} ${Math.round(performance.now() - t)} мс`),
      feed.from('shop').read('school', null).then((x: { kind: string }) => `${x.kind} ${Math.round(performance.now() - t)} мс`, String),
    ]);
    db.run('COMMIT'); db.close();
    return { h, s, r };
  });
  await job('8. странный Host и путь', async () => {
    const b = await up(dir()); const out: Record<string, string> = {};
    for (const [k, t] of Object.entries({
      'host пустой': 'GET /health HTTP/1.1\r\nhost:\r\n\r\n',
      'host негодный': 'GET /health HTTP/1.1\r\nhost: a b[\r\n\r\n',
      'host порт': 'GET /health HTTP/1.1\r\nhost: x:99999999\r\n\r\n',
      'путь //': 'GET // HTTP/1.1\r\nhost: x\r\n\r\n',
      'абсолютный': 'GET http://[bad/health HTTP/1.1\r\nhost: x\r\n\r\n',
      'HEAD': 'HEAD /health HTTP/1.1\r\nhost: x\r\n\r\n',
      '/health/': 'GET /health/ HTTP/1.1\r\nhost: x\r\n\r\n',
    })) { const r = await raw(b.url, t, 200); out[k] = r.got().replace(/\r\n/g, '|').slice(0, 260); }
    b.p.kill('SIGTERM'); await b.p.exited;
    return { out, stderr: (await new Response(b.p.stderr).text()).slice(0, 600) };
  });
  await job('9. feed.db удалён / подменён под живой шиной', async () => {
    const d = dir(); const b = await up(d); rmSync(join(d, 'feed.db'));
    const h = await fetch(`${b.url}/health`);
    const s = await new HttpFeed({ url: b.url }).send('shop', { run: 'r', events: [event('z')] }).then(() => 'принята', String);
    return [h.status, await h.text(), s];
  });
  await job('10. чужой слушает 0.0.0.0 на том же порту', async () => {
    const x = Bun.serve({ hostname: '0.0.0.0', port: 0, fetch: () => new Response() });
    const p = spawn('--data', dir(), '--port', String(x.port));
    const r = await Promise.race([p.exited, Bun.sleep(4000).then(() => 'работает')]);
    p.kill('SIGKILL'); await x.stop(true);
    return [r, await new Response(p.stderr).text()];
  });
  await job('11. запрос по живому соединению после сигнала', async () => {
    const b = await up(dir());
    const hang = await raw(b.url, 'POST /events HTTP/1.1\r\nhost: x\r\ndmg-app: x\r\ncontent-length: 9\r\n\r\n{', 50);
    const k = await raw(b.url, 'GET /health HTTP/1.1\r\nhost: x\r\n\r\n', 200);
    const was = k.got().length; const t = performance.now(); b.p.kill('SIGTERM');
    await Bun.sleep(300); k.s.write('GET /health HTTP/1.1\r\nhost: x\r\n\r\n'); await Bun.sleep(300);
    const r = await ended(b.p, t); hang.s.end();
    return { r, 'второй ответ': k.got().slice(was, was + 20) };
  });
} finally {
  for (const p of procs) p.kill('SIGKILL');
  rmSync(root, { recursive: true, force: true });
}
process.exit(0);
