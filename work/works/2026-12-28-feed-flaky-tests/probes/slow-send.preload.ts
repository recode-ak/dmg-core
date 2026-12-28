// bun test --preload ./work/works/2026-12-28-feed-flaky-tests/probes/slow-send.preload.ts src/cli/feed-command.test.ts -t "идущий запрос отвечен" --timeout 60000
// Случай 2: клиентский запрос партии опаздывает к серверу на 50 мс — так его задерживает занятая машина.
const real = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (init?.method === 'POST') await Bun.sleep(50);
  return real(input, init);
}) as typeof fetch;
