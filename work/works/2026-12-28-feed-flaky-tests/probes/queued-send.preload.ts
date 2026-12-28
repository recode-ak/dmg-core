// bun test --preload ./work/works/2026-12-28-feed-flaky-tests/probes/queued-send.preload.ts src/cli/feed-command.test.ts -t "идущий запрос отвечен" --timeout 60000
// Случай 2, код из журнала (ECONNRESET): партия ушла в ядро, а цикл событий сервера до неё не дошёл.
// Ответ /ping отдан тесту в том же ходе, где клиент послал партию: 100 мс цикл стоит.
const real = globalThis.fetch;
let sent: () => void = () => {};
const posted = new Promise<void>((r) => { sent = r; });
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (init?.method === 'POST') {
    await Bun.sleep(20); // после ответа на ping
    const answer = real(input, init);
    Bun.sleepSync(100); // сеть клиента — в своём потоке: запрос уже в очереди ядра
    sent();
    return answer;
  }
  const response = await real(input, init);
  const body = await response.text();
  if (String(input).endsWith('/ping')) await posted;
  return new Response(body, response);
}) as typeof fetch;
