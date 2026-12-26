// Ревью Ф2б: границы провода шины. Запуск: bun edges.ts (из любой папки копии), около 20 с.
import { connect } from 'node:net';
import { HttpFeed } from '../../../../../src/app/feed/http-feed';
import { MemoryFeed } from '../../../../../src/app/feed/memory-feed';
import { CommandEndpoint } from '../../../../../src/app/remote/command-endpoint';
import { FeedEndpoint } from '../../../../../src/app/remote/feed-endpoint';
import { MemoryLogger } from '../../../../../src/testing/memory-logger';

const T = Date.UTC(2026, 11, 26);
const env = (id: string, payload: unknown = { id }): any => ({
  name: 'a.b.c', payload, eventId: id, occurredAt: T, aggregateId: 'x',
  cause: { kind: 'job', job: 'j', runId: 'r' }, correlationId: 'c',
});
const ev = (from: string, id: string, payload?: unknown): any => ({ from, envelope: env(id, payload), to: 'all' });
const said = async (call: () => Promise<unknown>) => {
  try { return JSON.stringify(await call()).slice(0, 230); } catch (e: any) { return `${e.name}/${e.kind ?? ''}: ${e.message}`; }
};
const show = async (label: string, call: () => Promise<unknown>) => {
  const t = performance.now(); const out = await said(call);
  console.log(`   ${label} → ${out} (${(performance.now() - t).toFixed(0)} мс)`);
};
const servers: any[] = [];
const serve = (fetch: (r: Request) => any) => { const s = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch }); servers.push(s); return `http://127.0.0.1:${s.port}`; };
const bus = () => {
  const logger = new MemoryLogger();
  const feed = new MemoryFeed({ clock: () => T, logger });
  const url = serve(new FeedEndpoint({ feed, logger }).handle);
  return { logger, feed, url };
};
const logs = (l: MemoryLogger) => l.records.map((r) => `${r.level} ${r.message} ${JSON.stringify(r.meta ?? {}).slice(0, 150)}`);

console.log('1. имена приложения: партия и чтение соседом');
for (const name of ['Школа №1', ' a ', 'a%20b', '%', 'a/b?c#d&e=f+g', 'a\nb', '🙂', '\ud800', 'x'.repeat(20_000)]) {
  const { url, logger } = bus(); const http = new HttpFeed({ url });
  const label = JSON.stringify(name).slice(0, 24);
  await show(`${label} send`, () => http.send(name, { run: 'r', events: [ev(name, 'e1')] }));
  await show(`${label} read`, () => http.from(name).read('q', null));
  await show(`${label} читает`, () => http.from('нет').read(name, null));
  if (logger.records.length) console.log('      лог:', logs(logger));
}

console.log('2. HttpFeed над FeedEndpoint над HttpFeed');
{
  const inner = bus(); const logger = new MemoryLogger();
  const gate = serve(new FeedEndpoint({ feed: new HttpFeed({ url: inner.url }), logger }).handle);
  const http = new HttpFeed({ url: gate });
  await show('издатель неизвестен', () => http.from('p').read('q'));
  await show('партия', () => http.send('p', { run: 'r', events: [ev('p', 'e1'), ev('p', 'e2', 1n)] }));
  await show('чужой eventId', () => http.send('z', { run: 'r', events: [ev('z', 'e1')] }));
  await show('чтение', () => http.from('p').read('q', null));
  await show('5 МиБ', () => http.send('p', { run: 'r', events: Array.from({ length: 22 }, (_, i) => ev('p', `b${i}`, 'x'.repeat(240 * 1024))) }));
  await http.send('p', { run: 'r', events: [], bye: true });
  await show('попрощался', () => http.from('p').read('q'));
  console.log('   лог шлюза:', logs(logger)); logger.records.length = 0;
  servers[servers.length - 2].stop(true);
  await show('внутренняя лежит: партия', () => http.send('p', { run: 'r', events: [] }));
  await show('внутренняя лежит: чтение', () => http.from('p').read('q'));
  console.log('   лог шлюза, внутренняя лежит:', logs(logger));
  const l2 = new MemoryLogger();
  const wrong = serve(new FeedEndpoint({ feed: new HttpFeed({ url: serve(() => new Response('', { status: 404 })) }), logger: l2 }).handle);
  await show('у шлюза неверный адрес', () => new HttpFeed({ url: wrong }).send('p', { run: 'r', events: [] }));
  console.log('   лог шлюза, неверный адрес:', logs(l2));
}

console.log('3. адрес не той службы');
{
  const both = async (label: string, url: string) => {
    const http = new HttpFeed({ url });
    await show(`${label} send`, () => http.send('p', { run: 'r', events: [] }));
    await show(`${label} read`, () => http.from('p').read('q'));
  };
  const cmd = new CommandEndpoint({ dispatchByName: async () => { throw 1; } } as any, [], new MemoryLogger());
  await both('вход команд', serve(cmd.handle));
  await both('веб-страница на всё', serve(() => new Response('<html>', { headers: { 'content-type': 'text/html' } })));
  await both('403 от прокси', serve(() => new Response('', { status: 403 })));
  await both('405 статики', serve(() => new Response('', { status: 405 })));
  await both('путь /bus перед шиной', `${bus().url}/bus`);
}

console.log('4. клиент оборвал тело: настоящий вход');
{
  const { url, logger, feed } = bus(); let sends = 0;
  const orig = feed.send.bind(feed); feed.send = (a, b) => { sends++; return orig(a, b); };
  const body = JSON.stringify({ run: 'r', events: [ev('p', 'e1')] });
  await new Promise<void>((done) => {
    const s = connect(Number(new URL(url).port), '127.0.0.1', () => {
      s.write(`POST /events HTTP/1.1\r\nhost: x\r\ndmg-app: p\r\ncontent-length: ${body.length}\r\n\r\n${body.slice(0, 60)}`);
      setTimeout(() => { s.destroy(); setTimeout(done, 300); }, 200);
    });
  });
  console.log('   шина позвана:', sends, 'лог:', logs(logger));
}

console.log('5. ответ потерян, повтор; очередь под сбоями');
{
  const logger = new MemoryLogger(); const feed = new MemoryFeed({ clock: () => T, logger });
  const end = new FeedEndpoint({ feed, logger }); let n = 0;
  const url = serve(async (r) => {
    const post = r.method === 'POST'; const k = post ? n++ : -1;
    const a = await end.handle(r);
    if (!post) return a;
    if (k % 4 === 1) { await Bun.sleep(400); return a; }          // срок
    if (k % 4 === 2) return new Response('', { status: 502 });     // ответ подменён
    return a;
  });
  const http = new HttpFeed({ url }, 200); let fails = 0;
  const send = async (i: number) => { for (;;) try { return await http.send('p', { run: 'r', events: [ev('p', `e${i}`)] }); } catch { fails++; } };
  for (let i = 0; i < 30; i++) await send(i);
  const page: any = await http.from('p').read('q', null);
  console.log('   по одной: событий', page.events.length, 'по порядку', page.events.every((e: any, i: number) => e.envelope.eventId === `e${i}`), 'сбоев', fails);
}
{
  const order: string[] = []; const { url: u, feed } = bus(); void u;
  const end = new FeedEndpoint({ feed, logger: new MemoryLogger() });
  const url = serve(async (r) => { if (r.method === 'POST') order.push(JSON.parse(await r.clone().text()).run); await Bun.sleep(Math.random() * 10); return order.length % 5 === 0 ? new Response('', { status: 500 }) : end.handle(r); });
  const http = new HttpFeed({ url });
  const res = await Promise.allSettled([
    ...Array.from({ length: 40 }, (_, i) => http.send(i % 2 ? 'p' : 'z', { run: `${i}`, events: [] })),
    http.send('p', { run: '', events: [] }),
    http.send('p', { run: '39', events: [], bye: true }),
  ]);
  console.log('   разом 40 + негодная + bye: ушли по порядку', order.slice(0, 40).every((r, i) => r === `${i}`), 'ушло', order.length, 'отказов', res.filter((r) => r.status === 'rejected').length);
  await show('после bye', () => http.from('p').read('q'));
}

console.log('6. необычные события');
{
  const { url, logger } = bus(); const http = new HttpFeed({ url });
  await show('eventId — одиночный суррогат', () => http.send('p', { run: 'r', events: [ev('p', '\ud800')] }));
  const page: any = await http.from('p').read('q', null);
  console.log('   next:', JSON.stringify(page.next));
  await show('  чтение с этой закладки', () => http.from('p').read('q', page.next));
  await show('__proto__ в полях', () => http.send('p', { run: 'r', events: [ev('p', 'e2', JSON.parse('{"__proto__":{"a":1},"b":2}'))] }));
  const p2: any = await http.from('p').read('q', null);
  console.log('   дошло:', JSON.stringify(p2.events.at(-1).envelope.payload));
  let deep: any = 1; for (let i = 0; i < 100_000; i++) deep = [deep];
  await show('вложенность 100 000', () => http.send('p', { run: 'r', events: [ev('p', 'e3', deep)] }));
  const raw = `{"run":"r","events":[{"from":"p","envelope":${'['.repeat(100_000)}${']'.repeat(100_000)},"to":"all"}]}`;
  const r = await fetch(`${url}/events`, { method: 'POST', headers: { 'dmg-app': 'p' }, body: raw });
  console.log('   то же мимо клиента:', r.status, await r.text());
  const r2 = await fetch(`${url}/events`, { method: 'POST', headers: { 'dmg-app': 'p' }, body: `{"run":"r","events":[{"from":"p","envelope":{"eventId":"d","a":${'['.repeat(100_000)}${']'.repeat(100_000)}},"to":"all"}]}` });
  console.log('   то же с eventId:', r2.status, await r2.text());
  console.log('   лог:', logs(logger));
}

console.log('7. чужой ответ');
{
  let closed = 0;
  const url = serve(() => new Response(new ReadableStream({ async pull(c) { c.enqueue(new Uint8Array(65536)); await Bun.sleep(5); }, cancel() { closed++; } }), { status: 500 }));
  await show('500 с бесконечным телом', () => new HttpFeed({ url }).send('p', { run: 'r', events: [] }));
  await Bun.sleep(500); console.log('   соединение закрыто через 0,5 с:', closed === 1);
  await Bun.sleep(3000); console.log('   через 3,5 с:', closed === 1);
  const big = serve(() => Response.json({ refused: [{ eventId: 'e1', reason: 'я'.repeat(1_500_000) }] }));
  const receipt = await new HttpFeed({ url: big }).send('p', { run: 'r', events: [ev('p', 'e1')] });
  console.log('   причина отказа от шины принята длиной', receipt.refused[0]?.reason.length);
  const all = serve(() => Response.json({ refused: [{ eventId: 'e1', reason: '' }, { eventId: 'e1', reason: 'x' }] }));
  await show('повтор eventId и пустая причина', () => new HttpFeed({ url: all }).send('p', { run: 'r', events: [ev('p', 'e1')] }));
}
for (const s of servers) s.stop(true);
process.exit(0);
