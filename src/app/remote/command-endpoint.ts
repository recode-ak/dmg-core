import * as v from 'valibot';
import type { Command } from '#core/domain/contracts/command';
import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import { Caller, type Identified } from '#core/kernel/caller/caller';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import type { DomainError } from '#core/kernel/errors/error';
import { ErrorDef } from '#core/kernel/errors/error-def';
import { serializeError } from '#core/kernel/errors/serialize-error';
import { err, type Result } from '#core/kernel/result/result';
import { Trace } from '#core/kernel/trace/trace';
import type { Logger } from '../context';
import {
  bare,
  CALLER_HEADER,
  decodeHeader,
  readJson,
  STATUS,
  TRACE_HEADER,
  WireCommand,
} from './command-wire';

/**
 * То, что входу нужно от `ApiApp`. Свойство, а не метод: приложение с
 * субъектом богаче `{ uuid }` не проходит `tsc` — ролей у вызывающего по сети
 * нет.
 */
export type EndpointApi = {
  readonly dispatchByName: (
    module: string,
    command: Command,
    caller: Caller<Identified>,
    trace: Trace,
  ) => Promise<Result<unknown, DomainError>>;
};

const PATH = /^\/api\/([^/]+)$/;

/**
 * Вход верит вызывающему: раннер обязан задать `hostname: '127.0.0.1'` — без
 * него `Bun.serve` слушает все адреса. Адрес и `Origin` вход не проверяет.
 * Принимает команды `POST /api/<module>`; открыты только операции договоров
 * `modules`; внутренний Def вместо договора открыл бы все — отказ сборки.
 * @see docs/reference/transport.md
 */
export class CommandEndpoint {
  constructor(
    private readonly api: EndpointApi,
    private readonly modules: readonly AnyModuleDef[],
    private readonly logger: Logger,
  ) {
    const inner = modules.find((def) => !def.external);
    if (inner !== undefined) {
      throw new Error(
        `CommandEndpoint: модуль ${inner.name} — не внешний контракт: нужен external: true`,
      );
    }
  }

  readonly handle = async (request: Request): Promise<Response> => {
    const module = PATH.exec(new URL(request.url).pathname)?.[1];
    if (module === undefined) {
      return new Response('нет такого адреса', { status: 404 });
    }
    if (request.method !== 'POST') {
      return new Response('только POST', {
        status: 405,
        headers: { allow: 'POST' },
      });
    }
    const body = await readJson(request);
    if ('fault' in body) return this.refuse(module, body.fault);
    let caller: Caller;
    let trace: Trace;
    try {
      caller = Caller.fromJSON(
        decodeHeader(request.headers.get(CALLER_HEADER)),
        bare,
      );
      trace = Trace.fromJSON(decodeHeader(request.headers.get(TRACE_HEADER)));
    } catch (error) {
      return this.refuse(
        module,
        'нет или неверны заголовки',
        serializeError(error),
      );
    }
    // Замечания схемы в лог не идут: в них значения из тела.
    const parsed = v.safeParse(WireCommand, body.json);
    if (!parsed.success) return this.refuse(module, 'не команда');
    // `meta` команды дальше не толкуется — проверять нечего.
    const command = parsed.output as Command;
    try {
      return this.respond(await this.execute(module, command, caller, trace));
    } catch (error) {
      this.logger.error(
        `${module}.${command.uc}`,
        'Непредвиденный сбой входа',
        serializeError(error),
      );
      return this.respond(CoreErrors.SERVER_INTERNAL.err());
    }
  };

  private execute(
    module: string,
    command: Command,
    caller: Caller,
    trace: Trace,
  ): Promise<Result<unknown, DomainError>> {
    const { uc } = command;
    const open = this.modules.some(
      (m) => m.name === module && m.useCases.some(({ name }) => name === uc),
    );
    if (!open) {
      return Promise.resolve(
        CoreErrors.OPERATION_NOT_FOUND.err({ module, uc }),
      );
    }
    return this.api.dispatchByName(module, command, caller, trace);
  }

  private respond(res: Result<unknown, DomainError>): Response {
    if (res.ok) return Response.json(res);
    return Response.json(err(ErrorDef.serialize(res.error)), {
      status: STATUS[res.error.kind],
    });
  }

  private refuse(
    module: string,
    reason: string,
    meta?: Record<string, unknown>,
  ): Response {
    this.logger.warn(`api.${module}`, `Запрос отклонён: ${reason}`, meta);
    return new Response(reason, { status: 400 });
  }
}
