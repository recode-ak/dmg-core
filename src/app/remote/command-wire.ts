/**
 * Провод между приложением и сервисом (docs/reference/transport.md § 2):
 * общее для `HttpCommandTransport`, `HttpFeedSource`, `HttpFeed` и входов
 * `CommandEndpoint`, `FeedEndpoint`. Из пакета не экспортируется.
 */
import * as v from 'valibot';
import type {
  Caller,
  CallerJson,
  Identified,
} from '#core/kernel/caller/caller';
import type { ErrorKind } from '#core/kernel/errors/error';
import type { Trace, TraceJson } from '#core/kernel/trace/trace';

/** Имя приложения: `encodeURIComponent` от строки, не JSON. */
export const APP_HEADER = 'dmg-app';
export const CALLER_HEADER = 'dmg-caller';
export const TRACE_HEADER = 'dmg-trace';
export const MAX_BODY_BYTES = 4 * 1024 * 1024;

export const STATUS: Record<ErrorKind, number> = {
  validation: 422,
  unauthorized: 401,
  access: 403,
  not_found: 404,
  conflict: 409,
  internal: 500,
};

export const WireCommand = v.object({
  uc: v.string(),
  input: v.unknown(),
  meta: v.optional(v.unknown()),
});

export const WireResult = v.variant('ok', [
  v.object({ ok: v.literal(true), value: v.optional(v.unknown()) }),
  v.object({
    ok: v.literal(false),
    error: v.object({
      code: v.string(),
      kind: v.string(),
      payload: v.optional(v.unknown()),
    }),
  }),
]);

/** Адрес сервиса без хвостового `/`; негодный — исключение (ошибка сборки). */
export function serviceUrl(owner: string, url: string): string {
  const { protocol } = new URL(url);
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new Error(`${owner}: адрес не http — ${url}`);
  }
  // Путь дописывается в конец: после `?` или `#` он путём не станет.
  if (/[?#]/.test(url)) {
    throw new Error(`${owner}: в адресе лишнее после пути — ${url}`);
  }
  return url.replace(/\/+$/, '');
}

/**
 * Путь и параметры запроса. `Host` не читается: без него (HTTP/1.0) и с негодным
 * `request.url` — не адрес, и `new URL` бросил бы.
 */
export function targetOf(request: Request): URL {
  const target = request.url.replace(/^https?:\/\/[^/?#]*/, '');
  return new URL(`http://service${target}`);
}

/** Заголовок HTTP не несёт кириллицу — JSON кодируется. */
export function encodeHeader(json: unknown): string {
  return encodeURIComponent(JSON.stringify(json));
}

/** Обратно к `encodeHeader`; нет заголовка или он неверен — бросает. */
export function decodeHeader(raw: string | null): unknown {
  return JSON.parse(decodeURIComponent(raw ?? ''));
}

/** Из субъекта едет и принимается только `uuid`: роли сервису не нужны. */
export function bare(raw: unknown): Identified {
  return { uuid: (raw as Identified).uuid };
}

type PersonJson = Exclude<CallerJson<Identified>, { kind: 'system' }>;

function barePerson(json: PersonJson): PersonJson {
  if (json.kind === 'user') return { ...json, user: bare(json.user) };
  if (json.kind === 'delegate') {
    return {
      ...json,
      principal: bare(json.principal),
      actor: bare(json.actor),
    };
  }
  return json;
}

/** `caller.toJSON()`, где от каждого субъекта остался `uuid`. */
export function callerJson(caller: Caller): CallerJson<Identified> {
  const json = caller.toJSON();
  if (json.kind !== 'system') return barePerson(json);
  if (json.person === undefined) return json;
  return { ...json, person: barePerson(json.person) };
}

/**
 * Канал для сервиса — приложение; прежний канал уходит в посетителя: иначе
 * гости разных каналов сольются (D-56).
 */
export function traceJson(trace: Trace, app: string): TraceJson {
  const json = trace.toJSON();
  const { name, visitorId } = json.channel ?? {};
  return {
    ...json,
    channel: {
      name: app,
      ...(visitorId === undefined ? {} : { visitorId: `${name}:${visitorId}` }),
    },
  };
}

/** Тело как JSON; размер считается по мере чтения, `Content-Length` не в счёт. */
export async function readJson(
  message: Request | Response,
): Promise<
  | { readonly json: unknown }
  | { readonly fault: 'тело больше предела' | 'не JSON' }
> {
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  if (message.body !== null) {
    for await (const chunk of message.body) {
      size += chunk.byteLength;
      if (size > MAX_BODY_BYTES) return { fault: 'тело больше предела' };
      // `stream`: буква на стыке кусков не портится.
      text += decoder.decode(chunk, { stream: true });
    }
  }
  try {
    return { json: JSON.parse(text + decoder.decode()) };
  } catch {
    return { fault: 'не JSON' };
  }
}
