// SLOW_WHERE=test SLOW_MS=200 BUN_OPTIONS="--preload=$PWD/work/works/2026-12-29-feed-tests-load/probes/busy-count.preload.ts" bun test --timeout 60000 --rerun-each 15 src/app/feed/feed-sender.processes.test.ts -t "два процесса"
// Кто кого держит: каждый процесс на выходе печатает, сколько раз файл был занят, на каком запросе
// и сколько длилась самая долгая полоса отказов. Задержка COMMIT — та же, что в slow-commit.
import { Database } from 'bun:sqlite';
import './slow-commit.preload';

const slow = Database.prototype.run;
const counts: Record<string, number> = {};
let since: number | undefined;
let longest = 0;
Database.prototype.run = function (this: Database, sql: string, ...rest: never[]) {
  try {
    const result = slow.call(this, sql, ...rest);
    if (sql === 'COMMIT') since = undefined;
    return result;
  } catch (error) {
    if ((error as { code?: string }).code?.startsWith('SQLITE_BUSY')) {
      since ??= performance.now();
      longest = Math.max(longest, performance.now() - since);
      const key = `${this.filename.split('/').at(-1)} ${sql}`;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    throw error;
  }
} as typeof slow;
const kit = process.argv[1]?.includes('.test-kit') === true;
process.on('exit', () => {
  console.error(`[${kit ? 'отправитель' : 'тест'}] занято: ${JSON.stringify(counts)}, полоса до ${Math.round(longest)} мс`);
});
