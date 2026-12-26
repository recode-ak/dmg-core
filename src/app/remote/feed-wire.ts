/**
 * Провод лент (docs/reference/transport.md § 2) и шины (transport-bus.md):
 * общее для клиентов и входов. Из пакета не экспортируется.
 */
import * as v from 'valibot';
import type { FeedCursor } from '../feed/feed.types';
import { ABSENT } from '../feed/presence';

const Seq = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const Cursor = v.object({
  seq: Seq,
  eventId: v.pipe(v.string(), v.nonEmpty()),
});

/** Адрес шины: `POST` — партия, `GET` — чтение. */
export const EVENTS_PATH = '/events';

/** Партия в теле `POST /events`; имена и `eventId` проверяет шина. */
export const WireBatch = v.object({
  run: v.string(),
  events: v.array(
    v.object({
      from: v.string(),
      envelope: v.unknown(),
      to: v.optional(v.unknown()),
    }),
  ),
  bye: v.optional(v.literal(true)),
});

const Events = v.object({
  kind: v.literal('page'),
  events: v.array(v.object({ seq: Seq, envelope: v.unknown() })),
  next: v.nullable(Cursor),
});
const Lost = v.object({ kind: v.literal('lost'), head: v.nullable(Cursor) });

/** Страница ленты одного издателя: ответ 200 на `GET /feed`. */
export const Page = v.variant('kind', [Events, Lost]);

const Sign = v.object({ run: v.pipe(v.string(), v.nonEmpty()), mark: Seq });

/** Страница шины: та же с издателем, ответ 200 на `GET /events`. */
export const BusPage = v.variant('kind', [
  v.object({ ...Events.entries, publisher: Sign }),
  v.object({ ...Lost.entries, publisher: Sign }),
]);

/** Ответ 200 на `POST /events`. */
export const Receipt = v.object({
  refused: v.array(v.object({ eventId: v.string(), reason: v.string() })),
});

/** Тело 503: почему издателя нет на связи. */
export const Absent = v.object({
  absent: v.picklist(Object.keys(ABSENT) as (keyof typeof ABSENT)[]),
});

/** Параметры закладки в адресе; обратно — `cursorOf`. */
export function query(after: FeedCursor | null | undefined): string {
  if (after === undefined) return '';
  if (after === null) return '?after=0';
  const params = new URLSearchParams({
    after: String(after.seq),
    last: after.eventId,
  });
  return `?${params}`;
}

/**
 * Закладка из `after` и `last`; `after: undefined` — первое подключение.
 * Неверная — `undefined`.
 */
export function cursorOf(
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

/**
 * Номера растут и больше `after`, `next` не позади отданного и закладки: иначе
 * читатель спрашивал бы одно и то же по кругу. Первому подключению — ни
 * событий, ни `lost`; `lost` с концом на той же закладке — тот же круг.
 */
export function follows(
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
export function causeOf(error: unknown): string {
  const { code, name } = error as { code?: unknown; name?: unknown };
  return String(typeof code === 'string' ? code : name);
}
