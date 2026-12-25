import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
const S = import.meta.dir;
for (const mode of ['claim-first', 'done-after']) {
  const dir = mkdtempSync(tmpdir() + '/dmg-feed-');
  const pub = Bun.spawn(['bun', S + '/publisher.ts', dir + '/feed.db'], { stdin: 'pipe', stdout: 'pipe' });
  const port = new TextDecoder().decode((await pub.stdout.getReader().read()).value).trim();
  for (const n of [1, 2, 3]) await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body: JSON.stringify({ name: 'tasks.task.due', payload: { n }, eventId: 'e' + n, occurredAt: 1, aggregateId: 'a', cause: { kind: 'request', requestId: 'r' }, correlationId: 'c' }) });
  const first = Bun.spawn(['bun', S + '/reader.ts', mode, port, dir, '2'], { stdout: 'pipe', stderr: 'inherit' });
  await first.stdout.getReader().read();           // «в реакции» на событии 2
  first.kill('SIGKILL'); await first.exited;
  const second = Bun.spawn(['bun', S + '/reader.ts', mode, port, dir, '-'], { stdout: 'pipe', stderr: 'inherit' });
  const out = await new Response(second.stdout).text();
  console.log(`== ${mode}: ${out.trim()}\n${readFileSync(dir + '/effects.log', 'utf8')}`);
  pub.stdin.end(); await pub.exited;
}
