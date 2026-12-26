// Ревью Ф4а: проверка новой версией на живой базе; столбец без переноса. bun version.ts
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs'; import { join } from 'node:path';
const R = join(import.meta.dir, '../../../../../src/');
const { SqliteStore, SqliteRepository } = await import(R + 'app/sqlite/index.ts');
const { route } = await import(R + 'app/feed/route.ts');
const { TaskSqliteRepo } = await import(R + 'testing/example/backend/todo/infra/task.sqlite-repo.ts');
const { TaskAr, TaskArDef, TaskEvents } = await import(R + 'testing/example/platform/domain/todo/index.ts');
const { ExternalTodoModuleDef, FeedTodoModuleDef } = await import(R + 'testing/example/feed/feed-example.app.ts');
const dir = mkdtempSync(join(tmpdir(), 'dmg-store-')); const path = join(dir, 'todo.db'); const clock = Date.now;
const u = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const ar = (n: number) => TaskAr.create({ uuid: u(n), ownerId: u(1), title: 'Хлеб' }, Date.now()).value;
const t = async (n: string, f: () => Promise<unknown>) => console.log(n, '→', await f().then((x) => JSON.stringify(x) ?? 'ok', (e) => 'ОТКАЗ: ' + e.message));
const old = new SqliteStore({ path, modules: [FeedTodoModuleDef], clock }); const oldRepo = new TaskSqliteRepo(old);
await t('старая версия пишет', () => old.commit([oldRepo.writeOf(ar(2))], []));
const next = new SqliteStore({ path, modules: [FeedTodoModuleDef], clock, outgoing: { modules: [ExternalTodoModuleDef], routes: [route(TaskEvents.assigned, 'all')] } });
await t('новая (с outgoing) checkRecords на живой базе', () => new TaskSqliteRepo(next).checkRecords());
await t('старая после этого пишет', () => old.commit([oldRepo.writeOf(ar(3))], []));
await t('старая перезапущена, читает', () => new TaskSqliteRepo(new SqliteStore({ path, modules: [FeedTodoModuleDef], clock })).findById(u(2)));
// новый столбец
const p2 = join(dir, 'c.db'); const s1 = new SqliteStore({ path: p2, modules: [FeedTodoModuleDef], clock }); await s1.commit([new TaskSqliteRepo(s1).writeOf(ar(2))], []);
class V2 extends SqliteRepository { constructor(s: any) { super(TaskArDef, s, 'CREATE TABLE IF NOT EXISTS "task" (uuid TEXT PRIMARY KEY, version INTEGER NOT NULL, owner TEXT NOT NULL, assignee TEXT, title TEXT, state TEXT NOT NULL)', TaskAr.restore); } columns(a: any) { return { owner: a.ownerId, assignee: null, title: 'x' }; } }
const s2 = new SqliteStore({ path: p2, modules: [FeedTodoModuleDef], clock }); const r2 = new V2(s2);
await t('новый столбец без переноса: checkRecords', () => r2.checkRecords()); await t('checkEvents', () => s2.checkEvents());
await t('первая запись', () => s2.commit([r2.writeOf(ar(4))], []));
rmSync(dir, { recursive: true });
