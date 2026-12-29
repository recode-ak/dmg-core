// bun test --timeout 60000 --preload ./work/works/2026-12-29-feed-tests-load/probes/held-file.preload.ts src/app/feed/feed-sender.processes.test.ts
// Чужая транзакция держит `a.db` 2,5 с — дольше, чем хранилище ждёт занятый файл (2 с):
// с появлением помощника `write` и второго `send`. Отказ хранилища здесь законен, тест к нему не готов.
import { Database } from 'bun:sqlite';

const spawn = Bun.spawn;
const sends = new Map<string, number>();
Bun.spawn = ((command: string[], ...rest: never[]) => {
  const [, kit = '', dir = '', mode] = command;
  const child = spawn(command, ...rest);
  if (!kit.endsWith('feed-sender.process.test-kit.ts')) return child;
  if (mode === 'send') sends.set(dir, (sends.get(dir) ?? 0) + 1);
  if (mode === 'write') hold(dir);
  // Второй отправитель открыл базы и ждёт событий.
  if (mode === 'send' && sends.get(dir) === 2) setTimeout(() => hold(dir), 0);
  return child;
}) as typeof Bun.spawn;

function hold(dir: string) {
  const db = new Database(`${dir}/a.db`, { create: true });
  db.run('PRAGMA busy_timeout = 1000');
  db.run('BEGIN EXCLUSIVE');
  setTimeout(() => {
    db.run('ROLLBACK');
    db.close();
  }, 2500);
}
