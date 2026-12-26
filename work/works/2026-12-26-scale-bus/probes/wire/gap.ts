// Ревью Ф2б: два случая, которых нет в http-feed.test.ts. bun test ./gap.ts; поломки — timer.patch, stall.patch (git apply).
import { expect, test } from 'bun:test';
import { HttpFeed } from '../../../../../src/app/feed/http-feed';
const none = (run: string) => ({ run, events: [] });
const serve = (fetch: (r: Request) => Response | Promise<Response>) => Bun.serve({ hostname: '127.0.0.1', port: 0, fetch });
test('срок покрывает тело ответа', async () => {
  const s = serve(() => new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array([123])) })));
  const call = new HttpFeed({ url: `http://127.0.0.1:${s.port}` }, 200).send('p', none('1'));
  expect(await Promise.race([call.catch((e) => e.reason), Bun.sleep(2000)])).toBe('нет ответа (TimeoutError)');
  s.stop(true);
});
test('ожидание в очереди в срок не входит', async () => {
  const s = serve(async () => { await Bun.sleep(300); return Response.json({ refused: [] }); });
  const f = new HttpFeed({ url: `http://127.0.0.1:${s.port}` }, 500);
  expect(await Promise.all(['1', '2', '3'].map((r) => f.send('p', none(r))))).toHaveLength(3);
  s.stop(true);
});
