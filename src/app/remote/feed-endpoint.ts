import * as v from 'valibot';
import { serializeError } from '#core/kernel/errors/serialize-error';
import type { Logger } from '../context';
import type { Feed, FeedBatch } from '../feed/feed.types';
import { FeedError } from '../feed/feed-error';
import { ABSENT, FEED_SOURCE } from '../feed/presence';
import { APP_HEADER, readJson } from './command-wire';
import { cursorOf, EVENTS_PATH, WireBatch } from './feed-wire';

/**
 * Вход шины: `POST /events` — партия, `GET /events` — чтение одного издателя.
 * Имя в `dmg-app` — адрес, а не замок: раннер обязан задать
 * `hostname: '127.0.0.1'`; ключи — своей `identify` (прочитать тело —
 * `request.clone()`).
 * @see docs/reference/transport-bus.md
 */
export class FeedEndpoint {
  constructor(
    private readonly spec: {
      readonly feed: Feed;
      readonly logger: Logger;
      readonly identify?: (
        request: Request,
      ) => string | undefined | Promise<string | undefined>;
    },
  ) {}

  readonly handle = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (url.pathname !== EVENTS_PATH) {
      return new Response('нет такого адреса', { status: 404 });
    }
    const { method } = request;
    if (method !== 'GET' && method !== 'POST') {
      return new Response('только GET и POST', {
        status: 405,
        headers: { allow: 'GET, POST' },
      });
    }
    let app: string | undefined;
    try {
      app = await (this.spec.identify ?? byHeader)(request);
    } catch (error) {
      return this.fail('identify бросила — запрос не исполнен', error);
    }
    if (app === undefined || app === '') {
      return this.refuse(401, 'приложение не названо');
    }
    try {
      return method === 'GET'
        ? await this.read(app, url.searchParams)
        : await this.write(app, request);
    } catch (error) {
      if (error instanceof FeedError) return this.declined(app, error);
      return this.fail('Шина не ответила', error, { app });
    }
  };

  private async write(app: string, request: Request): Promise<Response> {
    let body: Awaited<ReturnType<typeof readJson>>;
    try {
      body = await readJson(request);
    } catch (error) {
      // Оборвалось у вызывающего — или его уже прочла `identify`.
      return this.refuse(400, 'тело не прочиталось', {
        app,
        ...serializeError(error),
      });
    }
    if ('fault' in body) {
      const status = body.fault === 'тело больше предела' ? 413 : 400;
      return this.refuse(status, body.fault, { app });
    }
    // Замечания схемы в лог не идут: в них значения из тела.
    const parsed = v.safeParse(WireBatch, body.json);
    if (!parsed.success) return this.refuse(400, 'не партия', { app });
    const batch = parsed.output as FeedBatch;
    return Response.json(await this.spec.feed.send(app, batch));
  }

  private async read(app: string, params: URLSearchParams): Promise<Response> {
    const publisher = params.get('from');
    if (!publisher) return this.refuse(400, 'издатель не назван', { app });
    const asked = cursorOf(params);
    if (asked === undefined) {
      return this.refuse(400, 'неверная закладка', { app });
    }
    return Response.json(
      await this.spec.feed.from(publisher).read(app, asked.after),
    );
  }

  /**
   * Отказ самой шины. Пропавший издатель — обычное состояние, не в лог; иная
   * причина (за входом — шина другого процесса) видна только здесь.
   */
  private declined(app: string, { kind, reason }: FeedError): Response {
    if (kind === 'unavailable') {
      const absent = absentOf(reason);
      if (absent === undefined) {
        const message = `Шина не отвечает: ${reason}`;
        this.spec.logger.warn(FEED_SOURCE, message, { app });
      }
      return Response.json({ absent }, { status: 503 });
    }
    return this.refuse(kind === 'setup' ? 400 : 413, reason, { app });
  }

  private fail(
    message: string,
    error: unknown,
    meta?: Record<string, unknown>,
  ): Response {
    this.spec.logger.error(FEED_SOURCE, message, {
      ...meta,
      ...serializeError(error),
    });
    return new Response('сбой шины', { status: 500 });
  }

  private refuse(
    status: 400 | 401 | 413,
    reason: string,
    meta?: Record<string, unknown>,
  ): Response {
    this.spec.logger.warn(FEED_SOURCE, `Запрос отклонён: ${reason}`, meta);
    return new Response(reason, { status });
  }
}

/** Код причины по её словам; чужие слова по сети не идут. */
function absentOf(reason: string): string | undefined {
  return Object.entries(ABSENT).find(([, words]) => words === reason)?.[0];
}

/** Имя по умолчанию — `dmg-app`; канала следа здесь нет. */
function byHeader(request: Request): string | undefined {
  try {
    return decodeURIComponent(request.headers.get(APP_HEADER) ?? '');
  } catch {
    return undefined;
  }
}
