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
  TRACE_HEADER,
  traceJson,
  WireResult,
} from './command-wire';

export type HttpCommandTransportSpec = {
  /** Адрес сервиса, `http` или `https`. */
  readonly url: string;
  /** Имя приложения — канал следа у сервиса. */
  readonly app: string;
  readonly logger: Logger;
  /** Предел на ответ вместе с телом; по умолчанию 3000. */
  readonly timeoutMs?: number;
};

/** Коды ответа, которые значат сбой самого сервиса, а не отказ операции. */
const BROKEN: readonly string[] = [
  CoreErrors.SERVER_INTERNAL.code,
  CoreErrors.OUTPUT_VALIDATION.code,
];

/**
 * Транспорт `ModuleApi` по HTTP к `CommandEndpoint` другого приложения. Сам не
 * повторяет и по редиректам не ходит: `SERVICE_UNAVAILABLE` на команде значит,
 * что исполнена ли она — неизвестно. Вход команды и тело ответа в лог не
 * пишутся.
 * @see docs/reference/transport.md
 */
export class HttpCommandTransport<U extends Identified = Identified>
  implements CommandTransport<U>
{
  private readonly base: string;

  /** Адрес не `http`/`https` и пустой `app` — исключение (ошибка сборки). */
  constructor(private readonly spec: HttpCommandTransportSpec) {
    const { protocol } = new URL(spec.url);
    if (protocol !== 'http:' && protocol !== 'https:') {
      throw new Error(`HttpCommandTransport: адрес не http — ${spec.url}`);
    }
    if (spec.app === '') {
      throw new Error('HttpCommandTransport: нет имени приложения');
    }
    this.base = spec.url.replace(/\/+$/, '');
  }

  async send(
    module: string,
    command: Command,
    caller: Caller<U>,
    trace: Trace,
  ): Promise<SerializedResult> {
    const { app, timeoutMs = 3000 } = this.spec;
    const headers = {
      'content-type': 'application/json',
      [APP_HEADER]: encodeURIComponent(app),
      [CALLER_HEADER]: encodeHeader(callerJson(caller)),
      [TRACE_HEADER]: encodeHeader(traceJson(trace, app)),
    };
    const sent = JSON.stringify(command);
    let status: number;
    let body: Awaited<ReturnType<typeof readJson>>;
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
      // До чтения тела: и `Result` в ответе 3xx — не ответ сервиса.
      if (status >= 300 && status < 400) {
        return this.unavailable(module, command, 'редирект', { status });
      }
      body = await readJson(response);
    } catch (error) {
      return this.unavailable(
        module,
        command,
        'нет ответа',
        serializeError(error),
      );
    }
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
    return err(
      ErrorDef.serialize(
        CoreErrors.SERVICE_UNAVAILABLE.make({ service: module }),
      ),
    );
  }
}
