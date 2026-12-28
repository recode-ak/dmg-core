// BUN_OPTIONS="--preload=$PWD/work/works/2026-12-28-feed-flaky-tests/probes/late-place.preload.ts" bun test --timeout 60000 src/app/feed/feed-reader.processes.test.ts -t "падение по кругу"
// Случай 1: первое чтение приложения сорвалось (шина сочла издателя молчащим),
// второе опоздало на секунду. Действует только в процессе приложения.
if (process.argv[1]?.endsWith('feed-reader.process.test-kit.ts')) {
  const real = globalThis.fetch;
  let reads = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/events?')) {
      reads++;
      if (reads === 1) return Response.json({ absent: 'silent' }, { status: 503 });
      if (reads === 2) await Bun.sleep(1000);
    }
    return real(input, init);
  }) as typeof fetch;
}
