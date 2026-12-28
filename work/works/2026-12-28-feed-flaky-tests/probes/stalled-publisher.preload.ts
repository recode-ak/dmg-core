// Остаток после правки (FeedReader, сверка дольше секунды), до неё — тоже красный.
// BUN_OPTIONS="--preload=$PWD/work/works/2026-12-28-feed-flaky-tests/probes/stalled-publisher.preload.ts" bun test --timeout 60000 src/app/feed/feed-reader.processes.test.ts
// Случай 1, откуда сорванное чтение: издатель замирает на 4 с — диск или процессор заняты.
// Действует только в процессе издателя; первое замирание — через 200 мс после старта.
if (process.argv[1]?.endsWith('feed-publisher.process.test-kit.ts')) {
  setTimeout(() => Bun.sleepSync(4000), 200);
}
