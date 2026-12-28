// bun test --preload ./work/works/2026-12-28-feed-flaky-tests/probes/slow-disk.preload.ts src/app/feed/feed-sender.test.ts -t "1000 событий" --timeout 60000
// Случай 3: каждая запись в файл базы ждёт диск на 200 мс дольше.
import { Database } from 'bun:sqlite';
const run = Database.prototype.run;
Database.prototype.run = function (this: Database, sql: string, ...rest: never[]) {
  if (sql === 'COMMIT') Bun.sleepSync(200);
  return run.call(this, sql, ...rest);
} as typeof run;
