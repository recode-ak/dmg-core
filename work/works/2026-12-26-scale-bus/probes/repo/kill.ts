// k.ts <dir> <шаг> <cache>: две записи по 300 КБ и событие, убить на шаге
import { Database } from 'bun:sqlite';
const [dir, step, cache] = process.argv.slice(2);
const d = new Database(`${dir}/k.db`, { create: true });
d.run('PRAGMA secure_delete = ON');
const big = (c: string) => c.repeat(300_000);
if (step === 'seed') { d.run('CREATE TABLE r (uuid TEXT PRIMARY KEY, version INTEGER, state TEXT)'); d.run('CREATE TABLE e (x)'); for (const u of 'ab') d.query('INSERT INTO r VALUES (?,1,?)').run(u, big('1')); process.exit(0); }
if (cache !== '0') d.run(`PRAGMA cache_size = ${cache}`);
const kill = (s: string) => { if (s === step) process.kill(process.pid, 'SIGKILL'); };
d.run('BEGIN IMMEDIATE'); kill('begin');
d.query("UPDATE r SET version=2, state=? WHERE uuid='a'").run(big('2')); kill('first');
d.query("UPDATE r SET version=2, state=? WHERE uuid='b'").run(big('2')); kill('second');
d.run("INSERT INTO e VALUES ('ev')"); kill('events');
d.run('COMMIT'); kill('commit');
