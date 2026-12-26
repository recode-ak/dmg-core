// Проба Ф4а: бэкап базы модуля командой гайда. bun backup.ts
import { Database } from 'bun:sqlite';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'dmg-backup-'));
const db = join(dir, 'todo.db');
const live = new Database(db, { create: true });
live.run('PRAGMA secure_delete = ON');
live.run('CREATE TABLE dmg_event (seq INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT)');
for (let i = 0; i < 5; i++) live.run('INSERT INTO dmg_event (v) VALUES (?)', [`e${i}`]);
live.run('DELETE FROM dmg_event WHERE seq = 5');
live.run('PRAGMA user_version = 7');

const CMD = 'import { Database } from "bun:sqlite"; const db = new Database(process.argv[1], { readonly: true }); db.run("PRAGMA busy_timeout = 10000"); db.run("VACUUM INTO ?", [process.argv[2]])';
const backup = (from: string, to: string) => {
  const r = Bun.spawnSync(['bun', '-e', CMD, from, to]);
  return `код ${r.exitCode} ${r.stderr.toString().split('\n').find((l) => /error/i.test(l)) ?? ''}`;
};
const look = (path: string) => {
  const c = new Database(path);
  const seq = c.query("SELECT seq FROM sqlite_sequence WHERE name='dmg_event'").get();
  const n = c.query('SELECT count(*) n FROM dmg_event').get();
  const uv = c.query('PRAGMA user_version').get();
  const ok = c.query('PRAGMA integrity_check').get();
  c.close();
  return JSON.stringify({ seq, n, uv, ok, mode: (statSync(path).mode & 0o777).toString(8) });
};
console.log('обычный:', backup(db, join(dir, 'a.db')), look(join(dir, 'a.db')));
console.log('поверх готовой копии:', backup(db, join(dir, 'a.db')));
console.log('базы нет:', backup(join(dir, 'no.db'), join(dir, 'b.db')), 'появилась:', existsSync(join(dir, 'no.db')));
live.run('BEGIN IMMEDIATE');
live.run("INSERT INTO dmg_event (v) VALUES ('открытая')");
console.log('идёт запись, не закрыта:', backup(db, join(dir, 'c.db')), look(join(dir, 'c.db')));
live.run('COMMIT');
// Писатель во время копии: сколько ждёт.
live.run('CREATE TABLE big (b BLOB)');
live.run('INSERT INTO big SELECT randomblob(1000000) FROM (WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x < 30) SELECT x FROM c)');
const child = Bun.spawn(['bun', '-e', CMD, db, join(dir, 'd.db')]);
await Bun.sleep(60);
live.run('PRAGMA busy_timeout = 60000');
const t = performance.now();
live.run("INSERT INTO dmg_event (v) VALUES ('во время копии')");
console.log('30 МБ: запись ждала', Math.round(performance.now() - t), 'мс; копия', await child.exited);
live.close();
rmSync(dir, { recursive: true });
