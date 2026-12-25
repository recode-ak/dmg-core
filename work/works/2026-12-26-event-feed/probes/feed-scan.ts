// Замер к D-177: просмотр ленты на каждой записи — по номерам и по `events_at`.
import { Database } from 'bun:sqlite';

for (const rows of [10_000, 100_000]) {
  const db = new Database(':memory:');
  db.run(
    'CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, envelope TEXT)',
  );
  const insert = db.query('INSERT INTO events (at, envelope) VALUES (?, ?)');
  const text = 'ю'.repeat(450);
  db.transaction(() => {
    for (let i = 0; i < rows; i++) insert.run(1000 + i, text);
  })();
  db.run('CREATE INDEX events_at ON events (at)');
  for (const column of ['seq', '+seq']) {
    const sql = `SELECT max(${column}) FROM events WHERE at < 500`;
    const start = performance.now();
    db.query(sql).get();
    const ms = (performance.now() - start).toFixed(2);
    const plan = db.query<{ detail: string }, []>(`EXPLAIN QUERY PLAN ${sql}`);
    console.log(rows, `max(${column})`, `${ms} мс`, plan.get()?.detail);
  }
}
