// bun work/works/2026-12-28-service-pause/probes/polis-live-way.ts
// Живой сервис; срок — подменой AbortSignal.timeout, как в open-polis-live.test.ts polis, пауза — подменой performance.now.
// И второй прогон без подмен: завис на самом деле, срок 200 мс, пауза 300 мс.
import { spyOn } from 'bun:test';
import { GuestCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import { ReadNoteUcDef } from '#core/app/remote/notebook.test-kit';
import { testAppContext } from '#core/testing/app-context';
import { HttpCommandTransport } from '#core/app/remote/http-command-transport';
let n = 0; let hung = false;
const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async () => { n += 1; if (hung) await Bun.sleep(2000); return Response.json({ ok: true, value: 1 }); } });
const { app, logs } = testAppContext();
const make = (o: object) => new HttpCommandTransport({ url: `http://127.0.0.1:${server.port}`, app: 'shop', logger: app.logger, ...o });
const send = (t: HttpCommandTransport) => t.send('notebook', ReadNoteUcDef.command({ text: 'a' }), new GuestCaller(), Trace.fromRequest({ requestId: 'r' })).then((r: any) => r.ok);
{ const t = make({ timeoutMs: 5000, pauseMs: 10_000 }); const real = performance.now.bind(performance); let shift = 0;
  using _c = spyOn(performance, 'now').mockImplementation(() => real() + shift);
  { using _t = spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort(new DOMException('срок', 'TimeoutError'))); console.log('срок:', await send(t)); }
  console.log('в паузе:', await send(t), 'дошло', n); shift = 10_000; console.log('после:', await send(t), 'дошло', n); }
{ n = 0; hung = true; const t = make({ timeoutMs: 200, pauseMs: 300 }); const at = Bun.nanoseconds(); const ms = () => Math.round((Bun.nanoseconds() - at) / 1e6);
  console.log('завис:', await send(t), ms()); for (let i = 0; i < 20; i += 1) await send(t); console.log('ещё 20 в паузе:', ms(), 'дошло', n);
  hung = false; await Bun.sleep(320); console.log('ожил:', await send(t), await send(t), 'дошло', n); }
console.log('журнал:', logs.map((l) => [l.level, l.message, l.meta])); process.exit(0);
