// bun test --preload ./work/works/2026-12-29-feed-tests-load/probes/late-sleep.preload.ts --timeout 60000 src/app/feed/event-stages.test.ts -t "в зависшем этапе"
// Машина занята: Bun.sleep просыпается на 60 мс позже — опрос until замечает событие с опозданием.
const real = Bun.sleep;
Bun.sleep = ((ms: number | Date) =>
  real(typeof ms === 'number' ? ms + 60 : ms)) as typeof Bun.sleep;
