// Проба Ф2в: `bun lock.ts` — замок второй шины, запись для /health, остановка сервера.
import { Database } from 'bun:sqlite';
import { chmodSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'probe-process-'));
const lock = join(dir, 'feed.lock');
const take = () => {
  const db = new Database(lock, { create: true });
  db.run('PRAGMA busy_timeout = 0');
  db.run('BEGIN EXCLUSIVE');
  return db;
};
if (process.argv[2] === 'hold') {
  const db = new Database(process.argv[3] ?? '', { create: true });
  db.run('BEGIN EXCLUSIVE');
  console.log('держу');
  await Bun.sleep(60_000);
  db.close();
}
const attempt = (what: string) => {
  try {
    take().close();
    console.log(what, '— взят');
  } catch (e) {
    console.log(what, '—', (e as { code?: string }).code);
  }
};

// 1. Замок: занят живым, свободен после SIGKILL.
const holder = Bun.spawn(['bun', import.meta.path, 'hold', lock], { stdout: 'pipe' });
await holder.stdout.getReader().read();
attempt('1. держит живой процесс');
holder.kill('SIGKILL');
await holder.exited;
attempt('1. после SIGKILL');
const mine = take();
attempt('1. тот же процесс, второе соединение');
mine.close();

// 2. /health: настоящая запись без смены данных.
const file = join(dir, 'feed.db');
const db = new Database(file, { create: true });
db.run('CREATE TABLE t (a)');
db.run('PRAGMA user_version = 2');
const changes = () => readFileSync(file).readUInt32BE(24);
const touch = (d: Database) => {
  d.run('BEGIN IMMEDIATE');
  try {
    d.run('PRAGMA user_version = 2');
    d.run('COMMIT');
  } catch (e) {
    if (d.inTransaction) d.run('ROLLBACK');
    throw e;
  }
};
const before = changes();
const t = performance.now();
for (let i = 0; i < 20; i++) touch(db);
console.log('2. счётчик изменений вырос на', changes() - before, 'мс на запись', ((performance.now() - t) / 20).toFixed(1));
const say = (what: string, body: () => void) => {
  try {
    body();
    console.log(what, '— прошло');
  } catch (e) {
    console.log(what, '—', (e as { code?: string }).code, String(e));
  }
};
chmodSync(dir, 0o555);
say('2. каталог только для чтения', () => touch(db));
chmodSync(dir, 0o755);
db.close();
chmodSync(file, 0o444);
say('2. файл только для чтения, новое соединение', () => touch(new Database(file, { create: true })));
chmodSync(file, 0o644);

// 3. stop() ждёт идущий запрос; простаивающее соединение не держит.
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch: async (r) => {
    if (r.method === 'POST') {
      await r.text();
      return new Response('тело');
    }
    await Bun.sleep(700);
    return new Response('ok');
  },
});
const url = `http://127.0.0.1:${server.port}`;
await (await fetch(url, { method: 'POST', body: 'x' })).text(); // остаётся в пуле
const flying = fetch(url).then((r) => r.text());
await Bun.sleep(100);
const s = performance.now();
await server.stop();
console.log('3. stop() ждал', Math.round(performance.now() - s), 'мс, ответ', await flying);

// 4. Тело, которое не кончается, держит stop().
const hung = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async (r) => new Response(await r.text()) });
const socket = await Bun.connect({ hostname: '127.0.0.1', port: hung.port ?? 0, socket: { data() {} } });
socket.write('POST / HTTP/1.1\r\nhost: x\r\ncontent-length: 100\r\n\r\nabc');
await Bun.sleep(100);
const h = performance.now();
const how = await Promise.race([hung.stop().then(() => 'сам'), Bun.sleep(2000).then(() => 'не дождались 2 с')]);
console.log('4. оборванное тело:', how, Math.round(performance.now() - h), 'мс');
const f = performance.now();
await Promise.race([hung.stop(true), Bun.sleep(2000)]);
console.log('4. stop(true):', Math.round(performance.now() - f), 'мс');

// 5. Занятый порт.
const busy = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
say('5. занятый порт', () => Bun.serve({ hostname: '127.0.0.1', port: busy.port, fetch: () => new Response() }));
say('5. порт 80', () => Bun.serve({ hostname: '127.0.0.1', port: 80, fetch: () => new Response() }));
rmSync(dir, { recursive: true, force: true });
process.exit(0);
