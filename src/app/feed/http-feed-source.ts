import * as v from 'valibot';
import { APP_HEADER, readJson, serviceUrl } from '../remote/command-wire';
import { causeOf, follows, Page, query } from '../remote/feed-wire';
import type { FeedCursor, FeedPage, FeedSource } from './feed.types';
import { FeedSourceError } from './feed-source-error';

/** Сколько ждать ответ вместе с телом. */
const TIMEOUT_MS = 3000;

/** Ответы сервиса, которые значат неверную настройку, а не его пропажу. */
const SETUP: Readonly<Record<number, string>> = {
  400: 'сервис не принял запрос',
  401: 'сервис не принял имя приложения',
  404: 'у сервиса нет ленты',
};

/**
 * Лента другого процесса по `GET /feed` к `CommandEndpoint`. Отказ —
 * `FeedSourceError`; сам не повторяет и по редиректам не ходит, тело ответа в
 * отказ не попадает.
 * @see docs/reference/transport.md
 */
export class HttpFeedSource implements FeedSource {
  private readonly base: string;

  private readonly timeoutMs: number;

  /**
   * Адрес не `http`/`https`, с `?` или `#` — исключение (ошибка сборки).
   * `timeoutMs` — для тестов.
   */
  constructor(spec: { url: string }, timeoutMs = TIMEOUT_MS) {
    this.timeoutMs = timeoutMs;
    this.base = serviceUrl('HttpFeedSource', spec.url);
  }

  async read(app: string, after?: FeedCursor | null): Promise<FeedPage> {
    let status: number;
    let body: Awaited<ReturnType<typeof readJson>> | undefined;
    try {
      const response = await fetch(`${this.base}/feed${query(after)}`, {
        redirect: 'manual',
        // Соединение из пула, уже закрытое сервисом, даёт ложный отказ.
        keepalive: false,
        headers: { [APP_HEADER]: encodeURIComponent(app) },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      status = response.status;
      if (status === 200) body = await readJson(response);
    } catch (error) {
      throw unavailable(`нет ответа (${causeOf(error)})`);
    }
    if (body === undefined) throw refusal(status);
    if ('fault' in body) throw unavailable(body.fault);
    const parsed = v.safeParse(Page, body.json);
    if (!parsed.success || !follows(parsed.output, after)) {
      throw unavailable('ответ не по протоколу');
    }
    return parsed.output;
  }
}

function unavailable(reason: string): FeedSourceError {
  return new FeedSourceError('unavailable', reason);
}

function refusal(status: number): FeedSourceError {
  const setup = SETUP[status];
  if (setup !== undefined) {
    return new FeedSourceError('setup', `${setup} (${status})`);
  }
  const redirect = status >= 300 && status < 400;
  return unavailable(redirect ? 'редирект' : `сервис ответил ${status}`);
}
