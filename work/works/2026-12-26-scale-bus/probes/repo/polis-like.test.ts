import type { Database } from 'bun:sqlite';
import { test } from 'bun:test';
import * as v from 'valibot';
import { type SqliteColumns, SqliteRepository, SqliteStore } from '#core/app/sqlite/index';
import { Aggregate } from '#core/domain/aggregate/aggregate';
import { AggregateDef } from '#core/domain/aggregate/aggregate-def';
import { ModuleDef } from '#core/domain/contracts/module-def';
import { ErrorDef } from '#core/kernel/errors/error-def';
import { BaseEntityFields, F } from '#core/kernel/fields/fields';
import { ok } from '#core/kernel/result/result';
import { RepoContract } from '#core/testing/repo-contract';
import { TempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';

const T0 = Date.UTC(2027, 0, 11);
const State = v.strictObject({ ...BaseEntityFields, person: F.string('p'), name: F.string('n'), turns: v.array(v.string()) });
type State = v.InferOutput<typeof State>;
const SessionArDef = AggregateDef.define({ name: 'session', label: 'Сессия', description: 'С.', state: State, events: {}, errors: ErrorDef.define('S', {}) });
class SessionAr extends Aggregate<typeof SessionArDef> {
  static create(uuid: string, name: string, turns: string[]) { return new SessionAr(SessionArDef, { ...SessionAr.newState(uuid, T0), person: 'ann', name, turns }); }
  static restore(s: State) { return new SessionAr(SessionArDef, s); }
  get key() { return this.state; }
  setTurns(t: string[]) { this.change(T0 + 1, (d) => { d.turns = t; return ok(); }); }
}
const M = ModuleDef.define({ name: 'art', label: 'А', description: 'А.', dependsOn: [], aggregates: [SessionArDef], useCases: [], reactions: [], jobs: [] });
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS session (uuid TEXT PRIMARY KEY, version INTEGER NOT NULL, person TEXT NOT NULL, name TEXT NOT NULL, state BLOB NOT NULL, UNIQUE (person, name)) STRICT;
  CREATE TABLE IF NOT EXISTS turn (key TEXT PRIMARY KEY, session TEXT NOT NULL) STRICT, WITHOUT ROWID;`;
class Repo extends SqliteRepository<typeof SessionArDef, SessionAr> {
  constructor(p: string) { super(SessionArDef, new SqliteStore({ path: p, modules: [M], clock: () => T0 }), SCHEMA, SessionAr.restore); }
  protected columns(ar: SessionAr): SqliteColumns { return { person: ar.key.person, name: ar.key.name }; }
  protected override encode(s: State) { return Bun.zstdCompressSync(JSON.stringify(s)); }
  protected override decode(x: unknown) { return JSON.parse(Bun.zstdDecompressSync(x as Uint8Array<ArrayBuffer>).toString()); }
  protected override writeBeside(db: Database, ar: SessionAr) { db.query('DELETE FROM turn WHERE session = ?').run(ar.uuid); for (const t of ar.key.turns) db.query('INSERT INTO turn VALUES (?, ?)').run(t, ar.uuid); }
  async findByTurn(key: string) { return this.found('WHERE uuid IN (SELECT session FROM turn WHERE key = ?)', key); }
}
/** Поломка: прежние строки соседней таблицы не убираются. */
class Stale extends Repo { protected override writeBeside(db: Database, ar: SessionAr) { for (const t of ar.key.turns) db.query('INSERT OR IGNORE INTO turn VALUES (?, ?)').run(t, ar.uuid); } }
const run = async (name: string, real: (p: string) => Repo, sample: (u: string) => SessionAr | State) => {
  const row = (u: string, t: string[]): State => ({ uuid: u, createdAt: T0, updatedAt: T0, version: 1, person: 'ann', name: u, turns: t });
  const c = new RepoContract<SessionAr, State, Repo>({ name, real, sample, restore: SessionAr.restore, queries: [{ name: 'findByTurn', rows: [row(testUuid(1), ['a']), row(testUuid(2), ['b'])], ask: (r) => r.findByTurn('a'), expect: [testUuid(1)] }] });
  const out: string[] = [];
  for (const s of c.scenarios()) { using d = TempDir.create('p9-'); try { await s.run(d); out.push(`${s.name.slice(0, 4)}ok`); } catch (e) { out.push(`${s.name.slice(0, 4)}${(e as Error).message.split('\n')[0]}`); } }
  console.log(name, out);
};
test('p9', async () => {
  await run('имя из uuid', (p) => new Repo(p), (u) => SessionAr.create(u, u, [`${u}-t`]));
  await run('имя одно на всех', (p) => new Repo(p), (u) => SessionAr.create(u, 'одна', []));
  await run('поломка writeBeside', (p) => new Stale(p), (u) => SessionAr.create(u, u, [`${u}-t`]));
});
