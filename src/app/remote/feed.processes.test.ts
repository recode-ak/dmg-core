import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync, statSync } from 'node:fs';
import { ok } from '#core/kernel/result/result';
import { testAppContext } from '#core/testing/app-context';
import { useTempDir } from '#core/testing/temp-dir';
import { testUuid } from '#core/testing/test-uuid';
import type { EventEnvelope } from '../events/event-envelope';
import type { FeedCursor, FeedPage } from '../feed/feed.types';
import { HttpFeedSource } from '../feed/http-feed-source';
import { SqliteEventFeed } from '../sqlite/sqlite-event-feed';
import { CommandEndpoint, type EndpointApi } from './command-endpoint';
import { feedEntry } from './feed.test-kit';

const SERVICE = `${import.meta.dir}/feed.service.test-kit.ts`;
const APP = 'школа';

const started: { kill(): void }[] = [];
afterAll(() => {
  for (const process of started) process.kill();
});

async function start(path: string, port = 0) {
  const service = Bun.spawn(['bun', SERVICE, path, String(port)], {
    stdin: 'pipe',
    stdout: 'pipe',
  });
  started.push(service);
  const { value } = await service.stdout.getReader().read();
  return { service, port: Number(new TextDecoder().decode(value)) };
}

const ids = (page: FeedPage): string[] =>
  page.kind === 'page'
    ? page.events.map((e) => (e.envelope as EventEnvelope).eventId)
    : [page.kind];

const next = (page: FeedPage): FeedCursor | null =>
  page.kind === 'page' ? page.next : page.head;

describe('лента на втором процессе', () => {
  const dir = useTempDir('feed-processes-');

  test('читается; чужая запись видна; убит — unavailable, поднят — с того же места', async () => {
    const path = dir().file('feed.db');
    const first = await start(path);
    const source = new HttpFeedSource({
      url: `http://127.0.0.1:${first.port}`,
    });

    const all = await source.read(APP, null);
    expect(ids(all)).toEqual([testUuid(1)]);

    // Разовая CLI издателя пишет в тот же файл.
    const cli = new SqliteEventFeed(path, Date.now);
    await cli.append([feedEntry(2)]);
    const second = await source.read(APP, next(all));
    expect(ids(second)).toEqual([testUuid(2)]);

    first.service.kill('SIGKILL');
    await first.service.exited;
    await expect(source.read(APP, next(second))).rejects.toMatchObject({
      kind: 'unavailable',
    });

    await cli.append([feedEntry(3)]);
    await start(path, first.port);
    expect(ids(await source.read(APP, next(second)))).toEqual([testUuid(3)]);
  });

  test('сто пустых чтений — журнал операций и лог пусты, файл не тронут', async () => {
    const path = dir().file('feed.db');
    const feed = new SqliteEventFeed(path, Date.now);
    await feed.append([feedEntry(1)]);
    const { app, logs, oplog } = testAppContext();
    const api: EndpointApi = { dispatchByName: async () => ok(1) };
    const { handle } = new CommandEndpoint(api, [], app.logger, { feed });
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: handle,
    });
    try {
      const source = new HttpFeedSource({
        url: `http://127.0.0.1:${server.port}`,
      });
      const head = next(await source.read(APP));
      const before = [readFileSync(path), statSync(path).mtimeMs] as const;

      for (let turn = 0; turn < 100; turn++) {
        expect(ids(await source.read(APP, head))).toEqual([]);
      }

      expect(readFileSync(path).equals(before[0])).toBe(true);
      expect(statSync(path).mtimeMs).toBe(before[1]);
      expect(oplog.records).toEqual([]);
      expect(logs).toEqual([]);
    } finally {
      await server.stop(true);
    }
  });
});
