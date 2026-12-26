// Прототип базы модуля: записи и события — одной синхронной транзакцией.
import { Database } from 'bun:sqlite';

export type Env = { eventId: string; name: string; aggregateId: string; occurredAt: number };
export type Write = (db: Database) => void;
export class Conflict extends Error {}

export class Store {
  readonly db: Database;
  constructor(path: string) {
    this.db = new Database(path, { create: true });
    this.db.run('PRAGMA busy_timeout = 2000');
    this.db.run(`CREATE TABLE IF NOT EXISTS rec (uuid TEXT PRIMARY KEY, version INTEGER NOT NULL, state TEXT NOT NULL)`);
    this.db.run(`CREATE TABLE IF NOT EXISTS event (seq INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL UNIQUE,
      aggregate_id TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, envelope TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new')`);
    this.db.run(`CREATE INDEX IF NOT EXISTS event_new ON event (seq) WHERE status = 'new'`);
  }
  async commit(writes: readonly Write[], events: readonly Env[], hook?: (step: number) => void): Promise<void> {
    this.db.transaction(() => {
      let step = 0;
      for (const w of writes) { w(this.db); hook?.(++step); }
      const q = this.db.query('INSERT INTO event (event_id, aggregate_id, name, at, envelope) VALUES (?,?,?,?,?)');
      for (const e of events) { q.run(e.eventId, e.aggregateId, e.name, e.occurredAt, JSON.stringify(e)); hook?.(++step); }
    }).immediate();
  }
  pending(limit: number): Env[] {
    return this.db.query<{ envelope: string }, [number]>(`SELECT envelope FROM event WHERE status = 'new' ORDER BY seq LIMIT ?`).all(limit).map((r) => JSON.parse(r.envelope));
  }
  mark(ids: readonly string[]): void {
    const q = this.db.query(`UPDATE event SET status = 'sent' WHERE event_id = ?`);
    this.db.transaction(() => { for (const id of ids) q.run(id); })();
  }
}
export const put = (uuid: string, from: number | undefined, to: number): Write => (db) => {
  const n = from === undefined
    ? db.query('INSERT OR IGNORE INTO rec VALUES (?,?,?)').run(uuid, to, '{}').changes
    : db.query('UPDATE rec SET version = ? WHERE uuid = ? AND version = ?').run(to, uuid, from).changes;
  if (n === 0) throw new Conflict(uuid);
};
