// bun work/works/2026-12-28-service-pause/probes/reaction-pause.ts
// Реакция на событие соседа и пауза: настоящие EventStages, транспорт, сервер и часы; попытки — из feed/limits.
import { GuestCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import { EventStages, type StageRun } from '#core/app/feed/event-stages';
import { HttpCommandTransport } from '#core/app/remote/http-command-transport';
import { ReadNoteUcDef } from '#core/app/remote/notebook.test-kit';
import { testAppContext } from '#core/testing/app-context';

type Case = { pauseMs?: number; timeoutMs?: number; alive: number; other?: number };

async function run({ pauseMs, timeoutMs, alive, other }: Case): Promise<string> {
  const from = performance.now();
  const sec = () => ((performance.now() - from) / 1000).toFixed(1);
  // Завис: запрос, пришедший до `alive` секунды, не получает ответа никогда.
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 0, fetch: () => (performance.now() - from < alive * 1000 ? new Promise<Response>(() => {}) : Response.json({ ok: true, value: 1 })) });
  const { app } = testAppContext();
  const transport = new HttpCommandTransport({ url: `http://127.0.0.1:${server.port}`, app: 'shop', logger: app.logger, pauseMs, timeoutMs });
  const send = () => transport.send('notebook', ReadNoteUcDef.command({ text: 'a' }), new GuestCaller(), Trace.fromRequest({ requestId: 'r' }));
  const tries: string[] = [];
  let skipped = false;
  const stages = new EventStages({
    api: { defs: [], reactionsTo: () => [{ module: 'm', name: 'r' }], react: async () => { const at = sec(); const res = await send(); tries.push(`${at}${res.ok ? ' ok' : ''}`); return res; } } as never,
    bus: { deliver: async () => {} } as never,
    logger: app.logger,
  });
  if (other !== undefined) setTimeout(() => void send(), other * 1000);
  await stages.run({ publisher: 'p', envelope: { name: 'e', eventId: '1' }, marks: { done: () => false, unfinished: () => 0, start: async () => {}, cancel: async () => {}, pass: async () => {} }, skipped: () => { skipped = true; }, pauses: true, stopped: new AbortController().signal, giveUp: async () => 'попытки кончились' } as unknown as StageRun);
  server.stop(true);
  return `timeoutMs ${timeoutMs ?? 3000}, pauseMs ${pauseMs ?? '—'}, ожил на ${alive}${other === undefined ? '' : `, чужой вызов на ${other}`}: ${skipped ? 'ПРОПУСК' : 'обработано'}; попытки (с, начало): ${tries.join(' | ')}`;
}

const cases: Case[] = [
  ...[2, 6, 8, 11].flatMap((alive) => [undefined, 5000, 6000, 7000, 10_000].map((pauseMs) => ({ pauseMs, alive }))),
  { pauseMs: 5000, timeoutMs: 10_000, alive: 12 },
  { pauseMs: 7000, timeoutMs: 10_000, alive: 12 },
  // Пробу занял другой вызов: сервис уже жив к последней попытке, а она не уходит.
  { pauseMs: 5000, alive: 8.8, other: 8.5 },
];
console.log((await Promise.all(cases.map(run))).join('\n'));
process.exit(0);
