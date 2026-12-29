// BUN_OPTIONS="--preload=$PWD/work/works/2026-12-29-feed-tests-load/probes/late-batch.preload.ts" bun test --timeout 60000 src/app/feed/feed-reader.processes.test.ts -t "настоящие сроки"
// Издатель с настоящими сроками (ускорение 1) замирает на 5 с перед первой партией с событием.
if (process.argv[1]?.endsWith('feed-publisher.process.test-kit.ts') && process.argv[4] === '1') {
  const real = globalThis.fetch;
  let late = false;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!late && String(init?.body).includes('"envelope"')) {
      late = true;
      Bun.sleepSync(5000);
    }
    return real(input, init);
  }) as typeof fetch;
}
