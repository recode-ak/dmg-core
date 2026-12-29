// BUN_OPTIONS="--preload=$PWD/work/works/2026-12-29-feed-tests-load/probes/taken-port.preload.ts" bun test --timeout 60000 src/app/feed/feed-reader.bus.processes.test.ts
// Порт, названный издателю аргументом, занят соседом, пока издатель стартует. Порт 0 соседу не достаётся.
const port = Number(process.argv[4] ?? 0);
if (process.argv[1]?.endsWith('feed-reader.bus.process.test-kit.ts') && port > 0) {
  Bun.serve({ hostname: '127.0.0.1', port, fetch: () => new Response('сосед') });
}
