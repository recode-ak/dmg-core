// Операция над JSON-файлом, убитая `SIGKILL` посреди пути события наружу;
// дальше работает другой процесс над теми же файлами.
import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryLogger } from '#core/testing/memory-logger';
import { TempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import type { EventEnvelope } from '../events/event-envelope';
import { rows, ShopModuleDef } from '../sqlite/sqlite-store.test-kit';
import { FeedSender } from './feed-sender';
import { openFeed } from './feed-sender.process.test-kit';
import {
  openOutgoing,
  openRecs,
  operate,
  storedOutbox,
} from './stored-outbox.process.test-kit';

const KIT = `${import.meta.dir}/stored-outbox.process.test-kit.ts`;

/** Операция своим процессом, который убивает себя на названном шаге. */
async function killed(dir: string, mode: 'before' | 'after') {
  const child = Bun.spawn(['bun', KIT, dir, mode], { stderr: 'inherit' });
  try {
    await child.exited;
    expect(child.signalCode).toBe('SIGKILL');
  } finally {
    child.kill('SIGKILL');
  }
}

const written = async (dir: string) =>
  (await openRecs(dir).rows()).map((r) => r.uuid);

const statuses = (dir: string) =>
  rows<{ status: string }>(
    join(dir, 'outgoing.db'),
    'SELECT status FROM dmg_event ORDER BY seq',
  ).map((r) => r.status);

/** Отправитель этого процесса. */
const sender = (dir: string) =>
  new FeedSender({
    app: 'shop',
    feed: openFeed(dir),
    stores: [openOutgoing(dir)],
    api: { defs: [ShopModuleDef] },
    logger: new MemoryLogger(),
    clock: Date.now,
  });

/** Записи, чьи события лежат в журнале шины. */
async function journal(dir: string): Promise<string[]> {
  const page = await openFeed(dir).from('shop').read('school', null);
  if (page.kind !== 'page') throw new Error('шина потеряла место');
  return page.events.map((e) => (e.envelope as EventEnvelope).aggregateId);
}

describe('StoredOutbox процессами', () => {
  test('убит между записью и исходящим — событие потеряно, следующее уходит', async () => {
    using temp = TempDir.create('stored-outbox-processes-');
    const dir = temp.path;

    await killed(dir, 'before');

    expect(await written(dir)).toEqual([testUuid(1)]);
    expect(existsSync(join(dir, 'outgoing.db'))).toBe(false);

    await operate(dir, 2, storedOutbox(openOutgoing(dir)));
    await sender(dir).flush();

    expect(await written(dir)).toEqual([testUuid(1), testUuid(2)]);
    expect(await journal(dir)).toEqual([testUuid(2)]);
  }, 30_000);

  test('убит после исходящего, до next — новый процесс отправляет один раз', async () => {
    using temp = TempDir.create('stored-outbox-processes-');
    const dir = temp.path;

    await killed(dir, 'after');

    // До шины событие не дошло: лежит в файле неотправленным.
    expect(statuses(dir)).toEqual(['new']);

    const own = sender(dir);
    await own.flush();
    await own.flush();

    expect(statuses(dir)).toEqual(['sent']);
    expect(await journal(dir)).toEqual([testUuid(1)]);
  }, 30_000);
});
