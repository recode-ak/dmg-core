// Издатель: лента в SQLite, номер — AUTOINCREMENT; GET /events?after=N
import { Database } from 'bun:sqlite';
const db = new Database(process.argv[2]!, { create: true });
db.run('CREATE TABLE IF NOT EXISTS feed (n INTEGER PRIMARY KEY AUTOINCREMENT, envelope TEXT NOT NULL)');
const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async (r) => {
  const url = new URL(r.url);
  if (r.method === 'POST') { db.query('INSERT INTO feed (envelope) VALUES (?)').run(await r.text()); return new Response('ok'); }
  const rows = db.query<{ n: number; envelope: string }, [number]>('SELECT n, envelope FROM feed WHERE n > ? ORDER BY n LIMIT 100').all(Number(url.searchParams.get('after')));
  return Response.json(rows.map((x) => ({ n: x.n, envelope: JSON.parse(x.envelope) })));
} });
console.log(server.port);
for await (const _ of Bun.stdin.stream());
process.exit(0);
