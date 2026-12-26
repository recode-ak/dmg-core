// Порядок между базами, пока вторая занята другим процессом, и stop() с HttpFeed
// при замершей шине. REPO=<клон> bun order.ts — около 15 с.
import { Database } from 'bun:sqlite';
import { join } from 'node:path';
import { base, changed, counted, dir, sender } from './lib';

{
  // Первая прочитана пустой, вторая занята 300 мс: причина легла в первую, следствие — во вторую.
  const [a, b] = [base('a.db'), base('b.db')];
  await a.commit([], [changed('старое-a')]);
  await b.commit([], [changed('старое-b')]);
  const { feed, batches } = counted();
  const at = sender(feed, [a, b]);
  await at.flush();
  const lock = new Database(join(dir, 'b.db'));
  lock.run('BEGIN EXCLUSIVE');
  const flushing = at.flush();
  await Bun.sleep(20);
  await base('a.db').commit([], [changed('причина', Date.now())]);
  await Bun.sleep(5);
  lock.run('ROLLBACK');
  await base('b.db').commit([], [changed('следствие', Date.now())]);
  await flushing;
  console.log(`1. ушло: ${batches.flat().filter((id) => !id.startsWith('старое')).join(', ')}`);
}
{
  const { HttpFeed } = await import(join(process.env.REPO!, 'src/app/feed/http-feed.ts'));
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 60, fetch: () => new Promise<Response>(() => {}) });
  await base('c.db').commit([], [changed('c1')]);
  const at = sender(new HttpFeed({ url: `http://127.0.0.1:${server.port}` }), [base('c.db')]);
  at.start();
  await Bun.sleep(50);
  const from = performance.now();
  await at.stop();
  console.log(`2. stop() при замершей шине: ${((performance.now() - from) / 1000).toFixed(1)} с`);
}
process.exit(0);
