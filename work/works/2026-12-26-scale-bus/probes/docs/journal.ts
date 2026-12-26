// Ревью Ф4а: журнал упавшей записи рядом с восстановленной базой. bun journal.ts
import { tmpdir } from 'node:os';
import { Database } from 'bun:sqlite';
import { existsSync, statSync, copyFileSync, rmSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
if (process.argv[2] === 'child') {
  const db = new Database(process.argv[3]!); db.run('PRAGMA secure_delete=ON'); db.run('PRAGMA cache_size=5');
  db.run('BEGIN IMMEDIATE'); db.run("UPDATE t SET v = v || 'X'"); db.run('INSERT INTO t(v) SELECT randomblob(900) FROM t');
  process.kill(process.pid, 'SIGKILL');
}
const CMD = 'import { Database } from "bun:sqlite"; const db = new Database(process.argv[1], { readonly: true }); db.run("PRAGMA busy_timeout = 10000"); db.run("VACUUM INTO ?", [process.argv[2]])';
const dir = mkdtempSync(join(tmpdir(), 'dmg-journal-')); const f = join(dir, 'a.db');
const see = (p: string) => { try { const d = new Database(p); const r = [d.query('select count(*) n from t').get(), d.query('pragma integrity_check').values().slice(0, 2)]; d.close(); return JSON.stringify(r).slice(0, 220); } catch (e) { return 'ОШИБКА ' + (e as Error).message; } };
for (const keep of [true, false]) {
  for (const x of [f, f + '-journal', join(dir, 'copy.db')]) rmSync(x, { force: true });
  const d = new Database(f, { create: true }); d.run('create table t(id integer primary key, v text)');
  for (let i = 0; i < 2000; i++) d.run('insert into t(v) values(?)', ['a'.repeat(900)]);
  console.log('копия код', Bun.spawnSync(['bun', '-e', CMD, f, join(dir, 'copy.db')]).exitCode);
  // база живёт дальше: много нового
  d.run('delete from t where id % 3 = 0'); d.run('create table u(x)'); for (let i = 0; i < 300; i++) d.run('insert into u values(randomblob(3000))'); d.close();
  Bun.spawnSync(['bun', import.meta.path, 'child', f]);
  console.log('после SIGKILL журнал:', existsSync(f + '-journal') && statSync(f + '-journal').size);
  const b = Bun.spawnSync(['bun', '-e', CMD, f, join(dir, 'c2.db')]); console.log('бэкап упавшей базы: код', b.exitCode, b.stderr.toString().split('\n').find(l => /rror/.test(l)));
  copyFileSync(join(dir, 'copy.db'), f); if (!keep) rmSync(f + '-journal');
  console.log(keep ? 'журнал оставлен:' : 'журнал убран:', see(f));
}
rmSync(dir, { recursive: true });
