// Сервис с одной негодной строкой (`null` вместо конверта) в базе: что с процессом.
// REPO=<клон> bun dies.ts; echo $? — до 3 с. BAD=0 — без поломки.
import { Database } from 'bun:sqlite';
import { join } from 'node:path';
import { base, changed, counted, dir, sender } from './lib';

await base('a.db').commit([], [changed('e1')]);
if (process.env.BAD !== '0') {
  const db = new Database(join(dir, 'a.db'));
  db.run("UPDATE dmg_event SET envelope = 'null'");
  db.close();
}
const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('ok') });
sender(counted().feed, [base('a.db')]).start();
console.log('сервис слушает');
setTimeout(async () => {
  console.log('через 2 с сервис отвечает:', await (await fetch(server.url)).text());
  process.exit(0);
}, 2000);
