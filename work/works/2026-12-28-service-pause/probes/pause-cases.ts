// bun work/works/2026-12-28-service-pause/probes/pause-cases.ts
// Случаи теста polis (paused-transport.test.ts) и свои — на прототипе; ждать нечего: fetch и performance.now подменены.
import { spyOn } from 'bun:test';
import { ApiApp } from '#core/app/api-app/api-app';
import { ModuleApi } from '#core/app/client/module-api';
import { NotebookRemoteDef, ReadNoteUcDef, WriteNoteUcDef } from '#core/app/remote/notebook.test-kit';
import { remoteModule } from '#core/app/remote/remote-module';
import { GuestCaller, UserCaller } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import { testAppContext } from '#core/testing/app-context';
import { HttpCommandTransport } from '#core/app/remote/http-command-transport';
let bad = 0;
const is = (name: string, got: unknown, want: unknown) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad += 1; console.log(ok ? 'ok  ' : 'НЕТ ', name, ok ? '' : `получено ${JSON.stringify(got)}, ждали ${JSON.stringify(want)}`); };
const PAUSE = 10_000, HUNG = 5000;
const command = ReadNoteUcDef.command({ text: 'a' });
const trace = Trace.fromRequest({ requestId: 'r' });
const silent = () => new DOMException('The operation timed out.', 'TimeoutError');
const refused = () => Object.assign(new TypeError('ECONNREFUSED: x'), { code: 'ECONNREFUSED' });
const reply = () => Response.json({ ok: true, value: 1 });
let now = 0;
using _n = spyOn(performance, 'now').mockImplementation(() => now);
function setup(over: object = {}) {
  now = 1000;
  const asked: { ok(r: Response): void; no(e: unknown): void }[] = [];
  const f = spyOn(globalThis, 'fetch').mockImplementation((() => new Promise((ok, no) => asked.push({ ok, no } as never))) as never);
  const { app, logs } = testAppContext();
  const t = new HttpCommandTransport({ url: 'http://h', app: 'shop', logger: app.logger, timeoutMs: HUNG, pauseMs: PAUSE, ...over });
  const send = (m = 'notebook') => t.send(m, command, new GuestCaller(), trace);
  const hang = async () => { const r = send(); now += HUNG; asked.at(-1)!.no(silent()); return r; };
  return { t, send, hang, asked, logs, app, f };
}
const code = (r: any) => (r.ok ? 'ok' : r.error.code);
const U = 'SERVICE_UNAVAILABLE';
{ const s = setup(); is('1 срок → отказ', code(await s.hang()), U); is('1 в паузе сразу', code(await s.send()), U); now += PAUSE - 1; await s.send(); is('1 до конца паузы не ходит', s.asked.length, 1); now += 1; void s.send(); is('1 срок вышел — идёт', s.asked.length, 2); is('1 журнал: одна строка', s.logs.map((l: any) => [l.message, l.meta]), [['Сервис недоступен: нет ответа', { message: 'The operation timed out.', name: 'TimeoutError', pauseMs: PAUSE }]]); }
for (const [n, r] of [['ответ', reply], ['отказ операции', () => Response.json({ ok: false, error: { code: 'NOTE_NOT_FOUND', kind: 'not_found' } }, { status: 404 })], ['сбой в сервисе', () => Response.json({ ok: false, error: { code: 'SERVER_INTERNAL', kind: 'internal' } }, { status: 500 })], ['502 HTML', () => new Response('<html>', { status: 502 })], ['307', () => new Response(null, { status: 307 })]] as const) { const s = setup(); await s.hang(); now += PAUSE; const probe = s.send(); is(`2 ${n}: остальные ждут`, [code(await s.send()), s.asked.length], [U, 2]); now += 3000; s.asked[1]!.ok(r()); await probe; void s.send(); void s.send(); is(`2 ${n} снимает паузу`, s.asked.length, 4); }
{ const s = setup(); await s.hang(); now += PAUSE; await s.hang(); now += PAUSE - 1; await s.send(); is('3 проба не дождалась — новые 10 с от её отказа', s.asked.length, 2); now += 1; void s.send(); is('3 потом идёт', s.asked.length, 3); }
{ const s = setup(); const a = s.send(); s.asked[0]!.no(refused()); await a; const b = s.send(); is('4 быстрый отказ паузы не ставит', s.asked.length, 2); now += 4999; s.asked[1]!.no(refused()); await b; void s.send(); is('4 и медленный не-срок — тоже', s.asked.length, 3); }
{ const s = setup(); await s.hang(); now += PAUSE; const a = s.send(); s.asked[1]!.no(refused()); await a; void s.send(); void s.send(); is('4 порт закрыт у пробы — снимает', s.asked.length, 4); }
{ const s = setup(); const late = s.send(); const fresh = s.send(); s.asked[1]!.ok(reply()); await fresh; now += HUNG; s.asked[0]!.no(silent()); await late; void s.send(); is('5 опоздавший срок паузы не ставит', s.asked.length, 3); is('5 и pauseMs в журнале нет', (s.logs[0] as any).meta.pauseMs, undefined); }
{ const s = setup({ pauseMs: 1000 }); await s.hang(); now += 1000; const p = s.send(); now += 1001; await s.send(); now += 3998; await s.send(); is('6 пауза короче срока: пока проба висит, вторая не идёт', s.asked.length, 2); s.asked[1]!.no(silent()); now += 1; await p; }
{ const s = setup(); await s.hang(); const { payload } = (await s.send('other') as any).error; is('7 пауза одна на модули, service — чей вызов', [payload, s.asked.length], [{ service: 'other' }, 1]); }
{ const s = setup({ pauseMs: undefined }); await s.hang(); void s.send(); is('8 не задано — как прежде', [s.asked.length, 'pauseMs' in (s.logs[0] as any).meta], [2, false]); }
{ const s = setup(); await s.hang(); now += PAUSE; const n: any = 1n; let threw = false; try { await s.t.send('notebook', { uc: 'x', input: n }, new GuestCaller(), trace); } catch { threw = true; } void s.send(); is('9 негодная команда бросает и пробу не занимает', [threw, s.asked.length], [true, 2]); }
{ // Повтор тем же requestId через ApiApp: в паузе запись отсева снимается.
  const s = setup(); const { logger } = s.app;
  const api = new ApiApp(s.app, [{ def: NotebookRemoteDef, create: (d: any) => remoteModule(NotebookRemoteDef, new ModuleApi(NotebookRemoteDef, s.t as never, logger), d) }] as never);
  await s.hang(); const user = new UserCaller({ uuid: 'u' }); const go = () => api.dispatch(NotebookRemoteDef, WriteNoteUcDef.command({ text: 'b' }) as never, user, trace);
  is('10 команда в паузе — отказ, не отправлена', [code(await go()), s.asked.length], [U, 1]); is('10 повтор тем же requestId в паузе — тот же отказ, не REQUEST_CONFLICT', code(await go()), U);
  now += PAUSE; const p = go(); await Bun.sleep(5); is('10 после паузы тот же requestId уходит', s.asked.length, 2); s.asked[1]!.ok(Response.json({ ok: true, value: { text: 'b', caller: 1, trace: 1, calls: 1 } })); is('10 и исполняется', code(await p), 'ok'); is('10 вторая — из отсева', [code(await go()), s.asked.length], ['ok', 2]); }
for (const x of [0, -1, 1.5, Number.NaN, Infinity, '10', null]) { let m = ''; try { setup({ pauseMs: x }); } catch (e) { m = (e as Error).message; } is(`11 pauseMs ${String(x)} — отказ сборки`, m !== '', true); }
console.log(bad === 0 ? 'всё сошлось' : `не сошлось: ${bad}`); process.exit(bad ? 1 : 0);
