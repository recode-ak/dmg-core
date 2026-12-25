import type { Clock } from '../context';
import type {
  Audience,
  EventFeed,
  FeedCursor,
  FeedEntry,
  FeedPage,
} from './feed.types';
import { FEED_RETENTION_MS } from './limits';
import { FEED_SELECT_LIMIT, pageOf } from './page';

type Row = {
  readonly seq: number;
  readonly eventId: string;
  readonly at: number;
  readonly to: Audience;
  /** `undefined` — срок вышел: осталось только место в ленте. */
  readonly envelope: string | undefined;
};

/**
 * Лента в памяти: для тестов и приложений без диска. Правила те же, что у
 * `SqliteEventFeed`: номера не повторяются, срок — 30 дней от следующей записи.
 */
export class MemoryEventFeed implements EventFeed {
  private rows: Row[] = [];
  private seq = 0;

  constructor(private readonly clock: Clock) {}

  async append(entries: readonly FeedEntry[]): Promise<void> {
    if (entries.length === 0) return;
    const at = this.clock();
    // Сначала вся партия: несериализуемый конверт не оставит половины.
    const added = entries.map(({ envelope, to }, i) => ({
      seq: this.seq + i + 1,
      eventId: envelope.eventId,
      at,
      to,
      envelope: JSON.stringify(envelope),
    }));
    this.expire(at);
    this.rows.push(...added);
    this.seq += added.length;
  }

  async read(app: string, after?: FeedCursor | null): Promise<FeedPage> {
    const last = this.rows.at(-1);
    const head = last ? { seq: last.seq, eventId: last.eventId } : null;
    if (after === undefined) return { kind: 'page', events: [], next: head };
    const known =
      after === null
        ? this.rows.every((r) => r.envelope !== undefined)
        : this.rows.some(
            (r) => r.seq === after.seq && r.eventId === after.eventId,
          );
    if (!known) return { kind: 'lost', head };
    const found = this.rows.flatMap(({ seq, eventId, to, envelope }) =>
      envelope !== undefined &&
      seq > (after?.seq ?? 0) &&
      (to === 'all' || to.app === app)
        ? [{ seq, eventId, envelope }]
        : [],
    );
    return pageOf(found.slice(0, FEED_SELECT_LIMIT), head);
  }

  /** Всё раньше последнего просроченного стирается, у него — конверт. */
  private expire(now: number): void {
    const cut = this.rows.findLastIndex((r) => r.at < now - FEED_RETENTION_MS);
    if (cut === -1) return;
    this.rows = this.rows
      .slice(cut)
      .map((r, i) => (i === 0 ? { ...r, envelope: undefined } : r));
  }
}
