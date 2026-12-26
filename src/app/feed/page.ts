import type { FeedCursor, FeedPage } from './feed.types';
import { FEED_PAGE_BYTES, FEED_PAGE_EVENTS } from './limits';

/** Строка журнала, отобранная для адресата: конверт — текстом JSON. */
export type FeedRow = FeedCursor & { readonly envelope: string };

type Unsigned<P> = P extends FeedPage ? Omit<P, 'publisher'> : never;

/** Страница до отметки издателя: её дописывает шина. */
export type UnsignedPage = Unsigned<FeedPage>;

/** Строк отбирать на одну больше страницы: так видно, что есть ещё. */
export const FEED_SELECT_LIMIT = FEED_PAGE_EVENTS + 1;

const encoder = new TextEncoder();

export const byteLength = (text: string): number =>
  encoder.encode(text).byteLength;

/**
 * Страница из отобранных строк (по порядку, после закладки): сколько влезло
 * в пределы. Влезло не всё — `next` на последнем отданном; всё — на конце
 * журнала `head`, и чужие события позади не перечитываются.
 */
export function pageOf(
  rows: readonly FeedRow[],
  head: FeedCursor | null,
): UnsignedPage {
  const events: { seq: number; envelope: unknown }[] = [];
  let bytes = 0;
  let last: FeedCursor | undefined;
  for (const row of rows) {
    bytes += byteLength(row.envelope);
    const full =
      events.length >= FEED_PAGE_EVENTS ||
      (events.length > 0 && bytes > FEED_PAGE_BYTES);
    if (full) break;
    events.push({ seq: row.seq, envelope: JSON.parse(row.envelope) });
    last = { seq: row.seq, eventId: row.eventId };
  }
  return {
    kind: 'page',
    events,
    next: events.length < rows.length && last ? last : head,
  };
}
