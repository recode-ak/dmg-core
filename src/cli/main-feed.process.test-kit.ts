// Для `bun --preload`: шина процессом, у которой срок остановки (`DRAIN_MS`)
// не кончается, — тест ждёт ответа на запрос, а не успевает к сроку.
const real = globalThis.setTimeout;
globalThis.setTimeout = ((handler: () => void, ms?: number) =>
  real(handler, ms === 3000 ? 3_600_000 : ms)) as typeof setTimeout;
