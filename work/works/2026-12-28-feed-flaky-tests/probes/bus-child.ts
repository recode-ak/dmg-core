// Шина для stop-states.ts: настоящая FeedCommand в своём процессе; команды — по IPC.
import { MemoryLogger } from '#core/testing/memory-logger';
import { FeedCommand } from '../../../../src/cli/feed-command';

const [cwd = '', port = '0'] = process.argv.slice(2);
let signal = () => {};
class Log extends MemoryLogger {
  override info(source: string, message: string, meta?: never): void {
    super.info(source, message, meta);
    const url = (meta as { url?: string } | undefined)?.url;
    if (url) process.send?.({ url });
  }
}
process.on('message', (m: { block?: number; stop?: boolean }) => {
  // Процесс стоит, ядро принимает; остановка — в том же ходе, до чтения сокетов.
  if (m.block) {
    process.send?.({ blocked: true });
    Bun.sleepSync(m.block);
  }
  if (m.stop) {
    signal();
    process.send?.({ stopping: performance.timeOrigin + performance.now() });
  }
});
const result = await new FeedCommand(cwd, {
  logger: new Log(),
  stopped: () => new Promise<void>((r) => { signal = r; }),
}).run(['--data', 'bus', '--port', port]);
process.send?.({ done: performance.timeOrigin + performance.now(), ok: result.ok });
setTimeout(() => process.exit(0), 50);
