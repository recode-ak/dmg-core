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
import type { FeedCursor, FeedSource } from '../feed/feed.types';
import {
  APP_HEADER,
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
const FEED_PATH = '/feed';

type EndpointOptions = {
  /** Лента издателя: открывает `GET /feed`. */
  readonly feed?: FeedSource;
  /**
   * Имя приложения, которое спрашивает, — и ленты, и команды; `undefined` или
   * пусто — 401. Нужно тело — `request.clone()`: прочитанное входу уже не
   * достанется, команда получит 400. По умолчанию — `dmg-app`, нет его —
   * канал следа.
   */
  readonly identify?: (
    request: Request,
  ) => string | undefined | Promise<string | undefined>;
};

/**
 * Вход верит вызывающему: раннер обязан задать `hostname: '127.0.0.1'` — без
 * него `Bun.serve` слушает все адреса. Адрес и `Origin` вход не проверяет.
 * Принимает команды `POST /api/<module>` и, с `feed`, отдаёт ленту
 * `GET /feed`; открыты только операции договоров `modules`; внутренний Def
 * вместо договора открыл бы все — отказ сборки.
 * @see docs/reference/transport.md
 */
export class CommandEndpoint {
  constructor(
    private readonly api: EndpointApi,
    private readonly modules: readonly AnyModuleDef[],
    private readonly logger: Logger,
    private readonly options: EndpointOptions = {},
  ) {
    const inner = modules.find((def) => !def.external);
    if (inner !== undefined) {
      throw new Error(
        `CommandEndpoint: модуль ${inner.name} — не внешний контракт: нужен external: true`,
      );
    }
  }

  readonly handle = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const { feed } = this.options;
    if (feed !== undefined && url.pathname === FEED_PATH) {
      if (request.method !== 'GET') return onlyMethod('GET');
      const named = await this.appOf(request, 'feed');
      if (named instanceof Response) return named;
      return this.page(feed, named, url.searchParams);
    }
    const module = PATH.exec(url.pathname)?.[1];
    if (module === undefined) {
      return new Response('нет такого адреса', { status: 404 });
    }
    if (request.method !== 'POST') return onlyMethod('POST');
    const app = await this.appOf(request, module);
    if (app instanceof Response) return app;
    let body: Awaited<ReturnType<typeof readJson>>;
    try {
      body = await readJson(request);
    } catch (error) {
      // Оборвалось у вызывающего — или его уже прочла `identify`.
      return this.refuse(module, 'тело не прочиталось', serializeError(error));
    }
    if ('fault' in body) return this.refuse(module, body.fault);
    let caller: Caller;
    let trace: Trace;
    try {
      caller = Caller.fromJSON(
        decodeHeader(request.headers.get(CALLER_HEADER)),
        bare,
      );
      trace = named(
        Trace.fromJSON(decodeHeader(request.headers.get(TRACE_HEADER))),
        app,
      );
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

  /** Имя приложения; не названо или `identify` бросила — готовый отказ. */
  private async appOf(
    request: Request,
    target: string,
  ): Promise<string | Response> {
    let app: string | undefined;
    try {
      app = await (this.options.identify ?? byHeaders)(request);
    } catch (error) {
      this.logger.error(
        `api.${target}`,
        'identify бросила — запрос не исполнен',
        serializeError(error),
      );
      return this.respond(CoreErrors.SERVER_INTERNAL.err());
    }
    if (app !== undefined && app !== '') return app;
    return this.refuse(target, 'приложение не названо', undefined, 401);
  }

  /** `GET /feed`: чтение — не операция, ни лога, ни журнала. */
  private async page(
    feed: FeedSource,
    app: string,
    params: URLSearchParams,
  ): Promise<Response> {
    const asked = cursorOf(params);
    if (asked === undefined) return this.refuse('feed', 'неверная закладка');
    try {
      return Response.json(await feed.read(app, asked.after));
    } catch (error) {
      this.logger.error(
        'api.feed',
        'Лента не прочиталась',
        serializeError(error),
      );
      return this.respond(CoreErrors.SERVER_INTERNAL.err());
    }
  }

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
    target: string,
    reason: string,
    meta?: Record<string, unknown>,
    status = 400,
  ): Response {
    this.logger.warn(`api.${target}`, `Запрос отклонён: ${reason}`, meta);
    return new Response(reason, { status });
  }
}

function onlyMethod(method: 'GET' | 'POST'): Response {
  return new Response(`только ${method}`, {
    status: 405,
    headers: { allow: method },
  });
}

/**
 * Имя по умолчанию: `dmg-app`; без него — канал следа, им называют себя
 * прежние клиенты. Негодный `dmg-app` каналом не подменяется.
 */
function byHeaders(request: Request): string | undefined {
  try {
    const raw = request.headers.get(APP_HEADER);
    if (raw !== null) return decodeURIComponent(raw);
    const trace = decodeHeader(request.headers.get(TRACE_HEADER));
    return Trace.fromJSON(trace).channel?.name;
  } catch {
    return undefined;
  }
}

/** Проверенное имя заменяет имя канала следа; посетитель остаётся. */
function named(trace: Trace, app: string): Trace {
  return Trace.fromJSON({
    ...trace.toJSON(),
    channel: { ...trace.channel, name: app },
  });
}

/**
 * Закладка из `after` и `last`; `after: undefined` — первое подключение.
 * Неверная — `undefined`.
 */
function cursorOf(
  params: URLSearchParams,
): { readonly after: FeedCursor | null | undefined } | undefined {
  const after = params.get('after');
  if (after === null) return { after: undefined };
  const seq = Number(after);
  if (!/^\d+$/.test(after) || !Number.isSafeInteger(seq)) return undefined;
  const eventId = params.get('last');
  if (eventId) return { after: { seq, eventId } };
  return seq === 0 ? { after: null } : undefined;
}
