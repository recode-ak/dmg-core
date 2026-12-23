/**
 * Сервис вторым процессом: `bun notebook.service.test-kit.ts [порт]`. Первая
 * строка stdout — порт; живёт, пока открыт stdin, — так процесс не переживает
 * убитый прогон тестов.
 */

import type { Identified } from '#core/kernel/caller/caller';
import { testAppContext } from '#core/testing/app-context';
import { ApiApp } from '../api-app/api-app';
import { CommandEndpoint } from './command-endpoint';
import {
  createNotebookModule,
  NotebookModuleDef,
  NotebookRemoteDef,
} from './notebook.test-kit';

const { app } = testAppContext();
const api = new ApiApp<Identified>(app, [
  { def: NotebookModuleDef, create: createNotebookModule },
]);
const endpoint = new CommandEndpoint(api, [NotebookRemoteDef], app.logger);
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.argv[2] ?? 0),
  fetch: endpoint.handle,
});
console.log(server.port);
for await (const _ of Bun.stdin.stream());
process.exit(0);
