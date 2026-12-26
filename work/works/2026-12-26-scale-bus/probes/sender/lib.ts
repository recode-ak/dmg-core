// Общее для edges.ts, hold.ts и cost.ts: код берётся из клона REPO.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repo = process.env.REPO;
if (!repo) throw new Error('REPO=<клон dmg-core>');
const from = (path: string) => import(join(repo, 'src', path));

export const { FeedSender } = await from('app/feed/feed-sender.ts');
export const { MemoryFeed } = await from('app/feed/memory-feed.ts');
export const { FeedError } = await from('app/feed/feed-error.ts');
export const { route } = await from('app/feed/route.ts');
export const { SqliteFeed } = await from('app/sqlite/sqlite-feed.ts');
export const { SqliteStore } = await from('app/sqlite/sqlite-store.ts');
export const { MemoryLogger } = await from('testing/memory-logger.ts');
export const { AT, ContractEvents, ContractModuleDef, ShopModuleDef, envelope, rows } =
  await from('app/sqlite/sqlite-store.test-kit.ts');

export const dir = mkdtempSync(join(tmpdir(), 'sender-review-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

export const base = (name: string, spec: object = {}) =>
  new SqliteStore({
    path: join(dir, name),
    modules: [ShopModuleDef],
    clock: Date.now,
    outgoing: {
      modules: [ContractModuleDef],
      routes: [route(ContractEvents.changed, 'all'), route(ContractEvents.closed, 'all')],
    },
    ...spec,
  });

export const changed = (id: string, at = AT, text = 'задача') =>
  envelope(id, text, 'shop.rec.changed', 1, at);

export const statuses = (name: string): string =>
  rows(join(dir, name), 'SELECT event_id AS id, status FROM dmg_event ORDER BY seq')
    .map((r: { id: string; status: string }) => `${r.id}:${r.status}`)
    .join(' ');

export const sender = (feed: unknown, stores: unknown[], over: object = {}, times?: object) =>
  new FeedSender(
    { app: 'shop', feed, stores, api: { defs: [ShopModuleDef] }, logger: new MemoryLogger(), clock: Date.now, ...over },
    ...(times ? [times] : []),
  );

/** Шина в памяти, считающая партии. */
export function counted() {
  const memory = new MemoryFeed({ clock: Date.now });
  const batches: string[][] = [];
  return {
    memory,
    batches,
    feed: {
      send(app: string, batch: any) {
        batches.push(batch.events.map((e: any) => String(e.envelope?.eventId)));
        return memory.send(app, batch);
      },
      from: (p: string) => memory.from(p),
    },
  };
}
