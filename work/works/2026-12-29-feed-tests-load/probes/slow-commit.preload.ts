// SLOW_MS=600 BUN_OPTIONS="--preload=$PWD/work/works/2026-12-29-feed-tests-load/probes/slow-commit.preload.ts" bun test --timeout 60000 src/cli/main-feed.test.ts -t "SIGKILL под"
// Диск занят: каждый COMMIT дольше на SLOW_MS. Действует на тест и на все его процессы;
// SLOW_WHERE=test — только на процесс теста, SLOW_WHERE=kit — только на поднятые им.
import { Database } from 'bun:sqlite';

const ms = Number(process.env.SLOW_MS ?? 200);
const inTest = process.argv[1] === undefined || /\.test\.ts$/.test(process.argv[1]) || Bun.main.endsWith('.test.ts');
const where = process.env.SLOW_WHERE;
if (where === undefined || (where === 'test') === inTest) {
  const run = Database.prototype.run;
  Database.prototype.run = function (this: Database, sql: string, ...rest: never[]) {
    if (sql === 'COMMIT') Bun.sleepSync(ms);
    return run.call(this, sql, ...rest);
  } as typeof run;
}
