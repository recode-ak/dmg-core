import * as v from 'valibot';
import type { Command } from '#core/domain/contracts/command';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { ErrorDef } from '#core/kernel/errors/error-def';
import { serializeError } from '#core/kernel/errors/serialize-error';
import { err } from '#core/kernel/result/result';
import type { SerializedResult } from '#core/kernel/result/serialized-result.types';
import type { Trace } from '#core/kernel/trace/trace';
import type { CommandTransport } from '../client/module-api';
import type { Logger } from '../context';
import {
  APP_HEADER,
  CALLER_HEADER,
  callerJson,
  encodeHeader,
  readJson,
  serviceUrl,
  TRACE_HEADER,
  traceJson,
  WireResult,
} from './command-wire';
import { ServicePause } from './service-pause';

export type HttpCommandTransportSpec = {
  /** Адрес сервиса, `http` или `https`. */
  readonly url: string;
  /** Имя приложения — канал следа у сервиса. */
  readonly app: string;
  readonly logger: Logger;
  /** Предел на ответ вместе с телом; по умолчанию 3000. */
  readonly timeoutMs?: number;
  /** Не дождались ответа — столько мс вызовы сразу получают отказ и к сервису не идут. Не задано — паузы нет. */
  readonly pauseMs?: number;
};

const DEFAULT_TIMEOUT_MS = 3000;

/** Коды ответа, которые значат сбой самого сервиса, а не отказ операции. */
const BROKEN: readonly string[] = [
  CoreErrors.SERVER_INTERNAL.code,
  CoreErrors.OUTPUT_VALIDATION.code,
];

/**
 * Транспорт `ModuleApi` по HTTP к `CommandEndpoint` другого приложения. Сам не
 * повторяет и по редиректам не ходит; `SERVICE_UNAVAILABLE` не говорит,
 * начиналась ли команда и исполнена ли. Вход команды и тело ответа в лог не
 * пишутся.
 * @see docs/reference/transport.md
 */
export class HttpCommandTransport<U extends Identified = Identified>
  implements CommandTransport<U>
{
  private readonly base: string;

  private readonly pause: ServicePause | undefined;

  /**
   * Адрес не `http`/`https`, с `?` или `#`, пустой `app`, `pauseMs` не целое от 1
   * — исключение (ошибка сборки).
   */
  constructor(private readonly spec: HttpCommandTransportSpec) {
    this.base = serviceUrl('HttpCommandTransport', spec.url);
    if (spec.app === '') {
      throw new Error('HttpCommandTransport: нет имени приложения');
    }
    const { pauseMs, timeoutMs = DEFAULT_TIMEOUT_MS } = spec;
    if (pauseMs === undefined) return;
    if (!Number.isInteger(pauseMs) || pauseMs < 1) {
      throw new Error(
        `HttpCommandTransport: pauseMs — нужно целое от 1 (мс), получено ${pauseMs}; пауза не нужна — не задавай`,
      );
    }
    this.pause = new ServicePause(pauseMs, timeoutMs);
  }

  async send(
    module: string,
    command: Command,
    caller: Caller<U>,
    trace: Trace,
  ): Promise<SerializedResult> {
    const { app, timeoutMs = DEFAULT_TIMEOUT_MS, pauseMs } = this.spec;
    const headers = {
      'content-type': 'application/json',
      [APP_HEADER]: encodeURIComponent(app),
      [CALLER_HEADER]: encodeHeader(callerJson(caller)),
      [TRACE_HEADER]: encodeHeader(traceJson(trace, app)),
    };
    const sent = JSON.stringify(command);
    // После сборки запроса: негодная команда бросает, не заняв пробу паузы.
    const mark = this.pause === undefined ? 0 : this.pause.enter();
    if (mark === undefined) return this.refused(module);
    let status: number;
    let body: Awaited<ReturnType<typeof readJson>> | { fault: 'редирект' };
    try {
      const response = await fetch(`${this.base}/api/${module}`, {
        method: 'POST',
        // 307 повторил бы `POST` по новому адресу.
        redirect: 'manual',
        // Соединение из пула, уже закрытое сервисом, даёт ложный отказ.
        keepalive: false,
        headers,
        body: sent,
        signal: AbortSignal.timeout(timeoutMs),
      });
      status = response.status;
      // Вместо чтения тела: и `Result` в ответе 3xx — не ответ сервиса.
      body =
        status >= 300 && status < 400
          ? { fault: 'редирект' }
          : await readJson(response);
    } catch (error) {
      // Стек сбоя связи ничего не добавляет: причина — в `message`.
      const { stack: _stack, ...meta } = serializeError(error);
      // По имени, а не по `signal.aborted`: занятый процесс при закрытом порте
      // получает `ECONNREFUSED` и после срока.
      if (meta.name !== 'TimeoutError') this.pause?.clear();
      else if (this.pause?.expire(mark)) meta.pauseMs = pauseMs;
      return this.unavailable(module, command, 'нет ответа', meta);
    }
    this.pause?.clear();
    if ('fault' in body) {
      return this.unavailable(module, command, body.fault, { status });
    }
    const parsed = v.safeParse(WireResult, body.json);
    if (!parsed.success) {
      return this.unavailable(module, command, 'ответ не по протоколу', {
        status,
      });
    }
    // `kind` на проводе — строка: восстановление по Def берёт его из Def.
    const wire = parsed.output as SerializedResult;
    if (wire.ok) return wire;
    const { code } = wire.error;
    if (BROKEN.includes(code)) {
      return this.unavailable(module, command, 'сбой в сервисе', {
        status,
        code,
      });
    }
    if (code === CoreErrors.OPERATION_NOT_FOUND.code) {
      this.spec.logger.warn(
        `${module}.${command.uc}`,
        'Сервис не знает операцию',
        { status },
      );
    }
    return wire;
  }

  private unavailable(
    module: string,
    command: Command,
    reason: string,
    meta: Record<string, unknown>,
  ): SerializedResult {
    this.spec.logger.warn(
      `${module}.${command.uc}`,
      `Сервис недоступен: ${reason}`,
      meta,
    );
    return this.refused(module);
  }

  private refused(module: string): SerializedResult {
    return err(
      ErrorDef.serialize(
        CoreErrors.SERVICE_UNAVAILABLE.make({ service: module }),
      ),
    );
  }
}
