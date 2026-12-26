import * as v from 'valibot';
import { APP_HEADER, readJson, serviceUrl } from '../remote/command-wire';
import {
  Absent,
  BusPage,
  causeOf,
  EVENTS_PATH,
  follows,
  query,
  Receipt,
} from '../remote/feed-wire';
import { Lock } from '../uow/lock';
import type {
  Feed,
  FeedBatch,
  FeedCursor,
  FeedPage,
  FeedReceipt,
  FeedSource,
} from './feed.types';
import { type Accepted, checkBatch } from './feed-batch';
import { FeedError } from './feed-error';
import { ABSENT, checkReader } from './presence';

/** Сколько ждать ответ вместе с телом. */
const TIMEOUT_MS = 3000;

/** Ответы шины, которые значат неверную настройку или партию. */
const DECLINED: Readonly<Record<number, readonly [FeedError['kind'], string]>> =
  {
    400: ['setup', 'шина не приняла запрос'],
    401: ['setup', 'шина не приняла имя приложения'],
    404: ['setup', 'по адресу нет шины'],
    413: ['tooLarge', 'запрос больше предела шины'],
  };

/** Прочие 4xx — настройка, а эти проходят сами: срок и частота запросов. */
const PASSING: ReadonlySet<number> = new Set([408, 429]);

/**
 * Шина другого процесса по `/events` к `FeedEndpoint`. Отказ — `FeedError`;
 * сам не повторяет и по редиректам не ходит. Партии одного экземпляра идут по
 * одной, в порядке вызовов. Чужого текста в причине отказа нет, кроме
 * `refused[].reason`: это слова шины.
 * @see docs/reference/transport-bus.md
 */
export class HttpFeed implements Feed {
  private readonly base: string;
  private readonly sends = new Lock();

  /**
   * Адрес не `http`/`https`, с `?` или `#` — исключение (ошибка сборки).
   * `timeoutMs` — для тестов.
   */
  constructor(
    spec: { url: string },
    private readonly timeoutMs = TIMEOUT_MS,
  ) {
    this.base = serviceUrl('HttpFeed', spec.url);
  }

  async send(app: string, batch: FeedBatch): Promise<FeedReceipt> {
    // До сети и очереди: партия — такой, какой её отдали.
    const { accepted, refused } = checkBatch(app, batch);
    const body = bodyOf(app, batch, accepted);
    const answer = await this.sends.run(() =>
      this.call(app, EVENTS_PATH, { method: 'POST', body }),
    );
    const receipt = v.safeParse(Receipt, answer);
    if (!receipt.success) throw offProtocol();
    // Чужой `eventId` пометил бы у издателя не то событие.
    const sent = new Set(accepted.map(({ eventId }) => eventId));
    const theirs = receipt.output.refused;
    if (!theirs.every(({ eventId }) => sent.has(eventId))) throw offProtocol();
    return { refused: [...refused, ...theirs] };
  }

  from(publisher: string): FeedSource {
    return { read: (app, after) => this.read(publisher, app, after) };
  }

  private async read(
    publisher: string,
    app: string,
    after: FeedCursor | null | undefined,
  ): Promise<FeedPage> {
    checkReader(publisher, app);
    const params = new URLSearchParams([
      ['from', publisher],
      ...new URLSearchParams(query(after)),
    ]);
    const answer = await this.call(app, `${EVENTS_PATH}?${params}`);
    const page = v.safeParse(BusPage, answer);
    if (!page.success || !follows(page.output, after)) throw offProtocol();
    return page.output;
  }

  /** Тело ответа 200 как JSON; иное — `FeedError`. */
  private async call(
    app: string,
    path: string,
    init?: RequestInit,
  ): Promise<unknown> {
    let status: number;
    let body: Awaited<ReturnType<typeof readJson>> = { fault: 'не JSON' };
    try {
      const response = await fetch(`${this.base}${path}`, {
        ...init,
        redirect: 'manual',
        // Соединение из пула, уже закрытое шиной, даёт ложный отказ.
        keepalive: false,
        headers: { [APP_HEADER]: encodeURIComponent(app) },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      status = response.status;
      if (status === 200 || status === 503) body = await readJson(response);
    } catch (error) {
      throw unavailable(`нет ответа (${causeOf(error)})`);
    }
    if (status !== 200) throw refusal(status, body);
    if ('fault' in body) throw unavailable(body.fault);
    return body.json;
  }
}

/** Тело партии: конверт — текстом из проверки, второй раз не собирается. */
function bodyOf(
  app: string,
  { run, bye }: FeedBatch,
  accepted: readonly Accepted[],
): string {
  const from = JSON.stringify(app);
  const events = accepted.map((event) => {
    const to = event.app === null ? 'all' : { app: event.app };
    return `{"from":${from},"envelope":${event.envelope},"to":${JSON.stringify(to)}}`;
  });
  const leave = bye === true ? ',"bye":true' : '';
  return `{"run":${JSON.stringify(run)},"events":[${events.join()}]${leave}}`;
}

function unavailable(reason: string): FeedError {
  return new FeedError('unavailable', reason);
}

function offProtocol(): FeedError {
  return unavailable('ответ не по протоколу');
}

function refusal(
  status: number,
  body: Awaited<ReturnType<typeof readJson>>,
): FeedError {
  const declined = DECLINED[status];
  if (declined !== undefined) {
    const [kind, reason] = declined;
    return new FeedError(kind, `${reason} (${status})`);
  }
  // Тело есть только у 503: у прочих отказов `call` его не читает.
  if ('json' in body) {
    const absent = v.safeParse(Absent, body.json);
    if (absent.success) return unavailable(ABSENT[absent.output.absent]);
  }
  if (status >= 300 && status < 400) return unavailable('редирект');
  const reason = `шина ответила ${status}`;
  const setup = status >= 400 && status < 500 && !PASSING.has(status);
  return new FeedError(setup ? 'setup' : 'unavailable', reason);
}
