// BUN_OPTIONS="--preload=$PWD/work/works/2026-12-28-feed-flaky-tests/probes/late-mark.preload.ts" bun test --timeout 60000 src/app/feed/feed-reader.processes.test.ts
// Случай 1, одни задержки, без подмены ответов: приложение стартует 3,2 с,
// вторая посылка издателя опаздывает на 4 с. Шине с часами ×10 это 30 с молчания.
// Случай «настоящие сроки» (ускорение 1) не трогается: он сам меряет 5 с доставки.
const fast = process.argv[4] !== '1' && process.argv[5] !== '1';
if (fast && process.argv[1]?.endsWith('feed-reader.process.test-kit.ts')) {
  Bun.sleepSync(3200);
}
if (fast && process.argv[1]?.endsWith('feed-publisher.process.test-kit.ts')) {
  const real = globalThis.fetch;
  let posts = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST' && ++posts === 2) await Bun.sleep(4000);
    return real(input, init);
  }) as typeof fetch;
}
