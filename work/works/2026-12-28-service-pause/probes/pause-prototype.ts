// Прототип формы для pause-cases.ts; код выбрасывается, продукт пишет следующая комната.
import * as v from 'valibot';
import { APP_HEADER, CALLER_HEADER, callerJson, encodeHeader, readJson, serviceUrl, TRACE_HEADER, traceJson, WireResult } from '#core/app/remote/command-wire';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { ErrorDef } from '#core/kernel/errors/error-def';
import { serializeError } from '#core/kernel/errors/serialize-error';
import { err } from '#core/kernel/result/result';

export class ServicePause {
  private until: number | undefined;
  private answers = 0;
  constructor(private readonly pauseMs: number, private readonly timeoutMs: number, private readonly now = () => performance.now()) {}
  enter(): number | undefined {
    if (this.until === undefined) return this.answers;
    const now = this.now();
    if (now < this.until) return undefined;
    this.until = now + Math.max(this.pauseMs, this.timeoutMs);
    return this.answers;
  }
  clear(): void { this.answers += 1; this.until = undefined; }
  expire(mark: number): boolean {
    if (mark !== this.answers) return false;
    this.until = this.now() + this.pauseMs;
    return true;
  }
}
type Spec = { url: string; app: string; logger: any; timeoutMs?: number; pauseMs?: number };
export class ProtoTransport {
  private readonly base: string;
  private readonly pause: ServicePause | undefined;
  constructor(private readonly spec: Spec) {
    this.base = serviceUrl('HttpCommandTransport', spec.url);
    const { pauseMs, timeoutMs = 3000 } = spec;
    if (pauseMs !== undefined && !(Number.isInteger(pauseMs) && pauseMs > 0)) throw new Error(`HttpCommandTransport: pauseMs — целое от 1, получено ${pauseMs}`);
    this.pause = pauseMs === undefined ? undefined : new ServicePause(pauseMs, timeoutMs);
  }
  async send(module: string, command: any, caller: any, trace: any): Promise<any> {
    const { app, timeoutMs = 3000, pauseMs } = this.spec;
    const headers = { 'content-type': 'application/json', [APP_HEADER]: encodeURIComponent(app), [CALLER_HEADER]: encodeHeader(callerJson(caller)), [TRACE_HEADER]: encodeHeader(traceJson(trace, app)) };
    const sent = JSON.stringify(command);
    // После сборки тела: негодная команда бросает, не заняв пробу.
    const mark = this.pause === undefined ? 0 : this.pause.enter();
    if (mark === undefined) return refuse(module);
    let status: number;
    let body: { json: unknown } | { fault: string };
    try {
      const response = await fetch(`${this.base}/api/${module}`, { method: 'POST', redirect: 'manual', keepalive: false, headers, body: sent, signal: AbortSignal.timeout(timeoutMs) });
      status = response.status;
      body = status >= 300 && status < 400 ? { fault: 'редирект' } : await readJson(response);
    } catch (error) {
      const { stack: _stack, ...meta } = serializeError(error);
      const paused = meta.name === 'TimeoutError' ? this.pause?.expire(mark) : this.pause?.clear();
      return this.unavailable(module, command, 'нет ответа', paused ? { ...meta, pauseMs } : meta);
    }
    this.pause?.clear();
    if ('fault' in body) return this.unavailable(module, command, body.fault, { status });
    const parsed = v.safeParse(WireResult, body.json);
    if (!parsed.success) return this.unavailable(module, command, 'ответ не по протоколу', { status });
    const wire = parsed.output as any;
    if (!wire.ok && ['SERVER_INTERNAL', 'OUTPUT_VALIDATION'].includes(wire.error.code)) return this.unavailable(module, command, 'сбой в сервисе', { status, code: wire.error.code });
    return wire;
  }
  private unavailable(module: string, command: any, reason: string, meta: any) {
    this.spec.logger.warn(`${module}.${command.uc}`, `Сервис недоступен: ${reason}`, meta);
    return refuse(module);
  }
}
const refuse = (module: string) => err(ErrorDef.serialize(CoreErrors.SERVICE_UNAVAILABLE.make({ service: module })));
