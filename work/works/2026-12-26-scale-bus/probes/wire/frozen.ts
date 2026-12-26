// Ревью Ф2б: шина замерла (SIGSTOP), партия и прощание не дождались ответа, шина ожила.
// bun frozen.ts — около 40 с.
import { HttpFeed } from '../../../../../src/app/feed/http-feed';
import { MemoryFeed } from '../../../../../src/app/feed/memory-feed';
import { FeedEndpoint } from '../../../../../src/app/remote/feed-endpoint';
import { MemoryLogger } from '../../../../../src/testing/memory-logger';

if (process.argv[2] === 'bus') {
  const logger = new MemoryLogger();
  const feed = new MemoryFeed({ clock: Date.now, logger });
  const seen: string[] = []; const send = feed.send.bind(feed);
  feed.send = (app, b) => { seen.push(b.bye ? 'bye' : `${b.events.length}`); return send(app, b); };
  const end = new FeedEndpoint({ feed, logger });
  const s = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (r) => new URL(r.url).pathname === '/seen' ? Response.json([seen.splice(0), logger.records.splice(0).map((x) => x.message)]) : end.handle(r) });
  console.log(s.port);
} else {
  const child = Bun.spawn(['bun', import.meta.path, 'bus'], { stdout: 'pipe' });
  const { value } = await child.stdout.getReader().read();
  const url = `http://127.0.0.1:${new TextDecoder().decode(value).trim()}`;
  const event = (from: string, id: string, size: number): any => ({ from, to: 'all', envelope: { name: 'a.b.c', payload: 'x'.repeat(size), eventId: id, occurredAt: 1, aggregateId: 'x', cause: { kind: 'job', job: 'j', runId: 'r' }, correlationId: 'c' } });
  const http = new HttpFeed({ url }, 500);
  for (const [count, size] of [[1, 100], [5, 20_000], [4, 200_000], [10, 100_000]] as const) {
    for (let i = 0; i < 4; i++) {
      const app = `p-${count}-${size}-${i}`;
      await http.send(app, { run: 'r', events: [] });
      await (await fetch(`${url}/seen`)).text();
      child.kill('SIGSTOP');
      const batch = http.send(app, { run: 'r', events: Array.from({ length: count }, (_, k) => event(app, `${app}-${k}`, size)) }).catch((e) => e.message);
      const bye = http.send(app, { run: 'r', events: [], bye: true }).catch((e) => e.message);
      const said = [await batch, await bye];
      child.kill('SIGCONT');
      await Bun.sleep(300);
      const seen = await (await fetch(`${url}/seen`)).text();
      const state = await http.from(app).read('q').then((p) => `жив, mark ${p.publisher?.mark}`, (e) => e.message);
      console.log(`${count}×${size}`, JSON.stringify(said), 'шина видела', seen, '→', state);
    }
  }
  child.kill(); process.exit(0);
}
