import type { Clock, Logger } from '../context';
import type { EventEnvelope } from '../events/event-envelope';
import type {
  Audience,
  Feed,
  FeedBatch,
  FeedCursor,
  FeedPage,
  FeedReceipt,
  FeedSource,
} from './feed.types';
import { type Accepted, checkBatch, TAKEN } from './feed-batch';
import { FeedError } from './feed-error';
import { FEED_RETENTION_MS, FEED_RUN_MS } from './limits';
import { FEED_SELECT_LIMIT, pageOf, type UnsignedPage } from './page';
import {
  ABSENT,
  checkReader,
  FeedWarnings,
  onAir,
  type Presence,
  signed,
} from './presence';

type Row = Omit<Accepted, 'envelope' | 'name'> & {
  readonly seq: number;
  readonly publisher: string;
  readonly at: number;
  /** `undefined` — срок вышел: осталось только место в журнале. */
  readonly envelope: string | undefined;
};

type Publisher = {
  presence: Presence;
  /** Запуски и время последней отметки каждого. */
  readonly runs: Map<string, number>;
};

type Sender = { flush(): Promise<void> };

/** Запуск того, кто отмечается без отправителя. */
const OWN_RUN = 'memory';

/**
 * Шина в памяти: для тестов и приложений в одном процессе. Правила те же, что
 * у `SqliteFeed`. `alive` — издатели без отправителя: им доступен `put`, по
 * времени они не молчат.
 */
export class MemoryFeed implements Feed {
  private rows: Row[] = [];
  private seq = 0;
  private readonly publishers = new Map<string, Publisher>();
  private readonly readers = new Set<string>();
  private readonly alive: ReadonlySet<string>;
  private readonly senders = new Map<string, Sender>();
  private readonly silenced = new Set<string>();
  private readonly warnings: FeedWarnings;
  private readonly clock: Clock;

  constructor(spec: {
    clock: Clock;
    logger?: Logger;
    alive?: readonly string[];
  }) {
    this.clock = spec.clock;
    this.alive = new Set(spec.alive);
    this.warnings = new FeedWarnings(spec.logger);
  }

  async send(app: string, batch: FeedBatch): Promise<FeedReceipt> {
    const { accepted, refused } = checkBatch(app, batch);
    const now = this.clock();
    this.sign(app, batch.run, batch.bye === true, now);
    this.expire(now);
    const taken = this.write(app, accepted, now);
    return { refused: [...refused, ...taken] };
  }

  /** Событие от издателя из `alive`, будто отданное его отправителем. */
  async put(
    from: string,
    envelope: EventEnvelope,
    to: Audience = 'all',
  ): Promise<void> {
    if (!this.alive.has(from)) {
      throw new Error(`MemoryFeed: издатель ${from} не назван в alive`);
    }
    const run = this.publishers.get(from)?.presence.run ?? OWN_RUN;
    const { refused } = await this.send(from, {
      run,
      events: [{ from, envelope, to }],
    });
    // Молча пропавшее событие теста не найти.
    for (const { eventId, reason } of refused) {
      throw new Error(`MemoryFeed: событие ${eventId} не принято: ${reason}`);
    }
  }

  /** Чтение издателя сначала дожидается его отправителя. */
  attach(publisher: string, sender: Sender): void {
    if (this.senders.has(publisher)) {
      throw new Error(`MemoryFeed: второй attach издателя ${publisher}`);
    }
    this.senders.set(publisher, sender);
  }

  /** Издатель молчит до своей следующей партии или `put`. */
  silence(publisher: string): void {
    const known =
      this.publishers.has(publisher) ||
      this.alive.has(publisher) ||
      this.senders.has(publisher);
    if (!known) {
      throw new Error(`MemoryFeed: silence незнакомого издателя ${publisher}`);
    }
    this.silenced.add(publisher);
  }

  from(publisher: string): FeedSource {
    return {
      read: (app, after) => this.read(publisher, app, after),
    };
  }

  private async read(
    publisher: string,
    app: string,
    after: FeedCursor | null | undefined,
  ): Promise<FeedPage> {
    checkReader(publisher, app);
    // До `flush`: событие может быть адресовано самому читателю.
    this.readers.add(app);
    if (!this.silenced.has(publisher)) await this.flush(publisher);
    const { run, mark } = this.present(publisher);
    return { ...this.page(publisher, app, after), publisher: { run, mark } };
  }

  /**
   * Сбой своей базы — причиной: иначе читатель назвал бы только имя
   * исключения. Значений полей в тексте нет — это обещает порт `Outgoing`.
   */
  private async flush(publisher: string): Promise<void> {
    try {
      await this.senders.get(publisher)?.flush();
    } catch (error) {
      if (error instanceof FeedError) throw error;
      const text = error instanceof Error ? error.message : String(error);
      throw new FeedError('unavailable', `исходящие не отданы: ${text}`);
    }
  }

  /** Отметка живого без отправителя, затем отказ тому, кого нет на связи. */
  private present(publisher: string): Presence {
    const now = this.clock();
    const silenced = this.silenced.has(publisher);
    const state = this.publishers.get(publisher)?.presence;
    if (this.alive.has(publisher) && !silenced && !state?.gone) {
      this.sign(publisher, state?.run ?? OWN_RUN, false, now);
    }
    const presence = this.publishers.get(publisher)?.presence;
    const found =
      silenced && !presence?.gone ? ABSENT.silent : onAir(presence, now);
    if (typeof found === 'string') {
      throw new FeedError('unavailable', found);
    }
    return found;
  }

  private sign(app: string, run: string, bye: boolean, now: number): void {
    const known = this.publishers.get(app);
    const runs = known?.runs ?? new Map<string, number>();
    for (const [name, at] of runs) {
      if (at < now - FEED_RUN_MS) runs.delete(name);
    }
    const next = signed(known?.presence, {
      run,
      known: runs.has(run),
      bye,
      now,
    });
    if (next === undefined) return;
    this.publishers.set(app, { presence: next.presence, runs });
    runs.set(run, now);
    this.silenced.delete(app);
    if (next.twice) this.warnings.twice(app);
  }

  /** Ответ — отказанные: их `eventId` записан другим издателем. */
  private write(
    publisher: string,
    accepted: readonly Accepted[],
    at: number,
  ): FeedReceipt['refused'] {
    const owners = new Map(this.rows.map((r) => [r.eventId, r.publisher]));
    const taken: FeedReceipt['refused'][number][] = [];
    for (const { eventId, app, envelope } of accepted) {
      const owner = owners.get(eventId);
      if (owner !== undefined && owner !== publisher) {
        taken.push({ eventId, reason: TAKEN });
        continue;
      }
      if (owner === undefined) {
        owners.set(eventId, publisher);
        const seq = ++this.seq;
        this.rows.push({ seq, eventId, publisher, at, app, envelope });
      }
      if (app !== null && !this.publishers.has(app) && !this.readers.has(app)) {
        this.warnings.stranger(app);
      }
    }
    return taken;
  }

  private page(
    publisher: string,
    app: string,
    after: FeedCursor | null | undefined,
  ): UnsignedPage {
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
    const found = this.rows.flatMap((row) =>
      row.publisher === publisher &&
      row.envelope !== undefined &&
      row.seq > (after?.seq ?? 0) &&
      (row.app === null || row.app === app)
        ? [{ seq: row.seq, eventId: row.eventId, envelope: row.envelope }]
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
