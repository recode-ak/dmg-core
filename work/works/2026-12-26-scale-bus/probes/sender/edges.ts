// Негодная строка базы, бросающие логгер и часы, негодная квитанция: жив ли цикл,
// крутится ли без паузы. Каждый случай — своим процессом, паузы настоящие.
// REPO=<клон> bun edges.ts — около 30 с.
import { Database } from 'bun:sqlite';
import { join } from 'node:path';

const rowsBad: Record<string, string> = {
  'конверт null': "UPDATE dmg_event SET envelope = 'null' WHERE event_id = 'e1'",
  'нет occurredAt': "UPDATE dmg_event SET envelope = json_remove(envelope, '$.occurredAt') WHERE event_id = 'e1'",
  'occurredAt строкой': "UPDATE dmg_event SET envelope = json_set(envelope, '$.occurredAt', '2026-12-26T10:00:00Z') WHERE event_id = 'e1'",
  'нет eventId': "UPDATE dmg_event SET envelope = json_remove(envelope, '$.eventId') WHERE event_id = 'e1'",
  'чужой eventId': "UPDATE dmg_event SET envelope = json_set(envelope, '$.eventId', 'other') WHERE event_id = 'e1'",
  'не JSON (для сравнения)': "UPDATE dmg_event SET envelope = 'x' WHERE event_id = 'e1'",
};
const others = ['логгер бросает на отказе', 'часы бросают при перерыве', 'квитанция без refused', 'без поломки'];

async function one(name: string, mode: string) {
  const { base, changed, counted, dir, FeedError, MemoryLogger, sender, statuses } = await import('./lib');
  await base('a.db').commit([], [changed('e1'), changed('e2')]);
  await base('b.db').commit([], [changed('e3', Date.now())]);
  const sql = rowsBad[name];
  if (sql) {
    const db = new Database(join(dir, 'a.db'));
    db.run(sql);
    db.close();
  }
  const { feed, batches } = counted();
  const logger = new MemoryLogger();
  const over: Record<string, unknown> = { logger };
  let bus: unknown = feed;
  if (name.startsWith('логгер')) {
    over.logger = { ...logger, info() {}, warn() {}, debug() {}, error() { throw new Error('EPIPE'); } };
    bus = { ...feed, send: async () => ({ refused: [{ eventId: 'e1', reason: 'нет' }] }) };
  }
  if (name.startsWith('часы')) {
    over.clock = () => { throw new Error('часы'); };
    bus = { ...feed, send: async () => { throw new FeedError('unavailable', 'нет ответа'); } };
  }
  if (name.startsWith('квитанция')) bus = { ...feed, send: async (a: string, b: any) => { await feed.send(a, b); return {}; } };
  const at = sender(bus, [base('a.db'), base('b.db')], over);
  const cpu = process.cpuUsage();
  const say = (text: string) => {
    const { user, system } = process.cpuUsage(cpu);
    console.log(`  ${text}; партий ${batches.length}, записей ${logger.records.length}, процессор ${((user + system) / 1000).toFixed(0)} мс; a: ${statuses('a.db')}; b: ${statuses('b.db')}`);
    for (const r of logger.records.slice(0, 2)) console.log(`    [${r.level}] ${r.message}`);
  };
  if (mode === 'flush') {
    await at.flush().then(() => say('flush: конец'), (e: Error) => say(`flush: бросил ${e.message}`));
    process.exit(0);
  }
  at.start();
  await Bun.sleep(1500);
  say('1,5 с цикла');
  await at.stop().then(() => console.log('  stop: тихо'), (e: Error) => console.log(`  stop: БРОСИЛ ${e.message}`));
  process.exit(0);
}

const [name, mode] = process.argv.slice(2);
if (name) await one(name, mode ?? 'loop');
else {
  for (const each of [...Object.keys(rowsBad), ...others]) {
    for (const how of ['loop', 'flush']) {
      const child = Bun.spawn(['bun', import.meta.path, each, how], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', env: process.env });
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
      const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      clearTimeout(timer);
      const end = child.signalCode ? 'ЗАВИС, снят через 5 с' : `код ${child.exitCode}`;
      console.log(`${each} / ${how}: ${end}\n${out.trimEnd()}`);
      const fault = err.split('\n').find((l) => /error:/i.test(l));
      if (fault) console.log(`  stderr: ${fault.trim()}`);
    }
  }
}
