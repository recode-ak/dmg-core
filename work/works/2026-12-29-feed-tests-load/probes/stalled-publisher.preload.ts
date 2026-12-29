// BUN_OPTIONS="--preload=$PWD/work/works/2026-12-29-feed-tests-load/probes/stalled-publisher.preload.ts" bun test --timeout 60000 src/app/feed/feed-reader.processes.test.ts
// Издатель замирает на 4 с — диск или процессор заняты; то же с шиной: feed-reader.bus.processes.test.ts.
// Действует только в процессе издателя; первое замирание — через 200 мс после старта.
if (process.argv[1]?.match(/feed-(publisher|reader\.bus)\.process\.test-kit\.ts$/)) {
  setTimeout(() => Bun.sleepSync(4000), 200);
}
