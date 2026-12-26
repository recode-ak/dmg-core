import * as v from 'valibot';
import { APP_HEADER, readJson, serviceUrl } from '../remote/command-wire';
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

const Seq = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const Cursor = v.object({
  seq: Seq,
  eventId: v.pipe(v.string(), v.nonEmpty()),
});
const Page = v.variant('kind', [
  v.object({
    kind: v.literal('page'),
    events: v.array(v.object({ seq: Seq, envelope: v.unknown() })),
    next: v.nullable(Cursor),
  }),
  v.object({ kind: v.literal('lost'), head: v.nullable(Cursor) }),
]);

/**
 * Лента другого процесса по `GET /feed` к `CommandEndpoint`. Отказ —
 * `FeedSourceError`; сам не повторяет и по редиректам не ходит, тело ответа в
 * отказ не попадает.
 * @see docs/reference/transport.md
 */
export class HttpFeedSource implements FeedSource {
  private readonly base: string;

  /** Адрес не `http`/`https`, с `?` или `#` — исключение (ошибка сборки). */
  constructor(spec: { url: string }) {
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
        signal: AbortSignal.timeout(TIMEOUT_MS),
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

function query(after: FeedCursor | null | undefined): string {
  if (after === undefined) return '';
  if (after === null) return '?after=0';
  const params = new URLSearchParams({
    after: String(after.seq),
    last: after.eventId,
  });
  return `?${params}`;
}

/**
 * Номера растут и больше `after`, `next` не позади отданного и закладки: иначе
 * читатель спрашивал бы одно и то же по кругу. Первому подключению — ни
 * событий, ни `lost`; `lost` с концом на той же закладке — тот же круг.
 */
function follows(
  page: v.InferOutput<typeof Page>,
  after: FeedCursor | null | undefined,
): boolean {
  if (page.kind === 'lost') {
    if (after === undefined) return false;
    return after === null ? page.head !== null : !same(page.head, after);
  }
  if (after === undefined) return page.events.length === 0;
  let last = after?.seq ?? 0;
  for (const { seq } of page.events) {
    if (seq <= last) return false;
    last = seq;
  }
  const { next } = page;
  // «Было пусто» и всё ещё пусто.
  if (next === null) return after === null && page.events.length === 0;
  if (next.seq === after?.seq) return same(next, after);
  return next.seq >= last;
}

function same(a: FeedCursor | null, b: FeedCursor): boolean {
  return a?.seq === b.seq && a.eventId === b.eventId;
}

/** Вид сбоя: `ECONNREFUSED`, `TimeoutError`; текст исключения в отказ не идёт. */
function causeOf(error: unknown): string {
  const { code, name } = error as { code?: unknown; name?: unknown };
  return String(typeof code === 'string' ? code : name);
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
