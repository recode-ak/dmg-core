// Ревью Ф2б: срок клиента на теле ответа и в очереди; закладка с одиночным суррогатом над файлом. bun slow.ts — около 15 с.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpFeed } from '../../../../../src/app/feed/http-feed';
import { FeedEndpoint } from '../../../../../src/app/remote/feed-endpoint';
import { SqliteFeed } from '../../../../../src/app/sqlite/sqlite-feed';
import { MemoryLogger } from '../../../../../src/testing/memory-logger';

const serve = (fetch: (r: Request) => any) => `http://127.0.0.1:${Bun.serve({ hostname: '127.0.0.1', port: 0, fetch }).port}`;
const t0 = performance.now();
const show = async (label: string, call: Promise<unknown>) => {
  const out = await call.then((x) => JSON.stringify(x), (e) => `${e.name}/${e.kind ?? ''}: ${e.message}`);
  console.log(`${label} → ${out.slice(0, 200)} (на ${((performance.now() - t0) / 1000).toFixed(1)} с)`);
};
const none = (run: string) => ({ run, events: [] });

for (const status of [200, 503]) {
  let n = 0;
  const http = new HttpFeed({ url: serve(() => n++ > 0 ? Response.json({ refused: [] }) : new Response(new ReadableStream({ async start(c) { c.enqueue(new TextEncoder().encode('{"re')); await Bun.sleep(60_000); } }), { status })) });
  await Promise.all([show(`${status}: тело замерло`, http.send('p', none('1'))), show('   следующая партия', http.send('p', none('2')))]);
}
{
  const http = new HttpFeed({ url: serve(async () => { await Bun.sleep(1500); return Response.json({ refused: [] }); }) });
  await Promise.all([1, 2, 3].map((i) => show(`очередь по 1,5 с, партия ${i}`, http.send('p', none(`${i}`)))));
}
{
  const dir = mkdtempSync(join(tmpdir(), 'wire-'));
  const logger = new MemoryLogger();
  const feed = new SqliteFeed({ path: join(dir, 'feed.db'), clock: () => 1, logger });
  const http = new HttpFeed({ url: serve(new FeedEndpoint({ feed, logger }).handle) });
  const event = (from: string, id: string): any => ({ from, to: 'all', envelope: { name: 'a.b.c', payload: 1, eventId: id, occurredAt: 1, aggregateId: 'x', cause: { kind: 'job', job: 'j', runId: 'r' }, correlationId: 'c' } });
  await http.send('ok', { run: 'r', events: [event('ok', 'e1')] });
  await http.send('p', { run: 'r', events: [event('p', '\ud800')] });
  const page: any = await http.from('ok').read('q', null);
  await show(`файл, суррогат: next ${JSON.stringify(page.next)}, чтение соседа с неё`, http.from('ok').read('q', page.next));
  rmSync(dir, { recursive: true });
}
process.exit(0);
