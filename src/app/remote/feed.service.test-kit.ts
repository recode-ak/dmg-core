/**
 * Издатель вторым процессом: `bun feed.service.test-kit.ts <файл> [порт]` —
 * пишет в ленту событие и отдаёт её по `/feed`. Первая строка stdout — порт;
 * живёт, пока открыт stdin.
 */
import { testAppContext } from '#core/testing/app-context';
import { SqliteEventFeed } from '../sqlite/sqlite-event-feed';
import { CommandEndpoint } from './command-endpoint';
import { feedEntry } from './feed.test-kit';

const { app } = testAppContext();
const feed = new SqliteEventFeed(process.argv[2] ?? '', Date.now);
const port = Number(process.argv[3] ?? 0);
// Только при первом запуске: поднятый заново отдаёт то, что в файле.
if (port === 0) await feed.append([feedEntry(1)]);
const api = {
  dispatchByName: () => Promise.reject(new Error('команд у издателя нет')),
};
const endpoint = new CommandEndpoint(api, [], app.logger, { feed });
const server = Bun.serve({
  hostname: '127.0.0.1',
  port,
  fetch: endpoint.handle,
});
console.log(server.port);
for await (const _ of Bun.stdin.stream());
process.exit(0);
