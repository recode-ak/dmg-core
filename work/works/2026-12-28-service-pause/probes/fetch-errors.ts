// bun work/works/2026-12-28-service-pause/probes/fetch-errors.ts
// Что бросает fetch: имя, код, текст; пароль адреса и тело — попадают ли в них; занятый процесс.
import { spyOn } from 'bun:test';
const PW = 'sekret';
const hang = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => Bun.sleep(3000).then(() => new Response('x')) });
const half = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"ok":')); } })) });
const reset = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data(s) { s.terminate(); } } });
const auth: (string | null)[] = [];
const seen = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (r) => { auth.push(r.headers.get('authorization')); return new Response('{}'); } });
const closed = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
const closedPort = closed.port; closed.stop(true);
async function go(name: string, url: string, ms: unknown = 100, busy = 0) {
  const start = performance.now();
  try {
    const p = fetch(url, { method: 'POST', body: '{}', redirect: 'manual', keepalive: false, signal: AbortSignal.timeout(ms as number) }).then((r) => r.text());
    if (busy) { const end = performance.now() + busy; while (performance.now() < end); }
    await p; console.log(name, 'ok');
  } catch (e) {
    const x = e as Error & { code?: unknown };
    const all = Object.getOwnPropertyNames(x).map((k) => `${k}=${String((x as never)[k]).slice(0, 160)}`).join(' | ');
    console.log(`${name}: name=${x.name} code=${String(x.code)} isError=${x instanceof Error} msg=${x.message} ms=${Math.round(performance.now() - start)} пароль=${(all + x.stack + x.message).includes(PW)}\n    own: ${all.replaceAll('\n', '⏎')}`);
  }
}
const u = (port: number | undefined) => `http://user:${PW}@127.0.0.1:${port}/api/x`;
await go('закрыт', u(closedPort));
await go('срок', u(hang.port));
await go('срок посреди тела', u(half.port));
await go('обрыв', u(reset.port));
await go('нет имени', `http://user:${PW}@no-such-host.invalid/api/x`, 5000);
await go('порт закрыт, процесс занят 300 мс при сроке 100', u(closedPort), 100, 300);
await go('жив, процесс занят 300 мс при сроке 100', u(seen.port), 100, 300);
await go('жив, адрес с паролем', u(seen.port));
console.log('authorization:', auth);
for (const bad of [0, -1, Number.NaN, Infinity]) await go(`timeoutMs ${bad}`, u(closedPort), bad);
const spy = spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('The operation timed out.', 'TimeoutError') as never);
await go('подмена fetch', u(1)); spy.mockRestore();
process.exit(0);
