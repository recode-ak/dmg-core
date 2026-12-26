import { expect, it, describe as suite } from 'bun:test';
import type { Clock } from '../app/context';
import type { EventEnvelope } from '../app/events/event-envelope';
import type {
  Audience,
  EventFeed,
  FeedCursor,
  FeedPage,
  FeedSource,
} from '../app/feed/feed.types';
import {
  FEED_PAGE_BYTES,
  FEED_PAGE_EVENTS,
  FEED_RETENTION_MS,
} from '../app/feed/limits';
import { TEST_NOW } from './app-context';
import { type TempDir, useTempDir } from './temp-dir';
import { testUuid } from './test-uuid';

/** Открытая лента одного случая. */
export type EventFeedHandle = {
  readonly feed: EventFeed;
  /** Читать через него, а не из `feed` (лента по сети). */
  readonly source?: FeedSource;
  /** Занять хранилище чужой записью; возвращает отпускание. */
  readonly busy?: () => () => void;
  /** Освободить открытое (сервер) — после случая, и упавшего тоже. */
  readonly close?: () => void | Promise<void>;
};

export type EventFeedKit = {
  readonly name: string;
  open(spec: { readonly dir: TempDir; readonly clock: Clock }): EventFeedHandle;
};

export type EventFeedScenario = {
  readonly name: string;
  run(dir: TempDir): Promise<void>;
};

type Page = Extract<FeedPage, { kind: 'page' }>;

const APP = 'школа';

/** Страниц в одном случае заведомо меньше. */
const DRAIN_PAGES = 20;

/** Лента одного случая с часами, которые двигает случай. */
class Stage {
  now = TEST_NOW;
  private readonly handle: EventFeedHandle;
  private readonly source: FeedSource;

  constructor(kit: EventFeedKit, dir: TempDir) {
    this.handle = kit.open({ dir, clock: () => this.now });
    this.source = this.handle.source ?? this.handle.feed;
  }

  get busy(): EventFeedHandle['busy'] {
    return this.handle.busy;
  }

  async close(): Promise<void> {
    await this.handle.close?.();
  }

  envelope(n: number, payload: Record<string, unknown> = {}): EventEnvelope {
    return {
      name: 'todo.task.created',
      payload,
      eventId: testUuid(n),
      occurredAt: this.now,
      aggregateId: testUuid(1),
      cause: { kind: 'request', requestId: `r-${n}` },
      correlationId: `c-${n}`,
    };
  }

  /** Одна партия: события с номерами `ids` одному адресату. */
  send(to: Audience, ...ids: number[]): Promise<void> {
    return this.handle.feed.append(
      ids.map((n) => ({ envelope: this.envelope(n), to })),
    );
  }

  append(envelopes: readonly EventEnvelope[]): Promise<void> {
    return this.handle.feed.append(
      envelopes.map((envelope) => ({ envelope, to: 'all' })),
    );
  }

  read(after?: FeedCursor | null, app = APP): Promise<FeedPage> {
    return this.source.read(app, after);
  }

  async page(after?: FeedCursor | null, app = APP): Promise<Page> {
    const page = await this.read(after, app);
    if (page.kind !== 'page') throw new Error(`лента ответила ${page.kind}`);
    return page;
  }

  /** Курсор конца ленты — тот, что получает первое подключение. */
  async head(): Promise<FeedCursor> {
    const { next } = await this.page();
    if (next === null) throw new Error('лента пуста');
    return next;
  }

  /** `eventId` всех страниц начиная с `after`. */
  async drain(after: FeedCursor | null = null, app = APP): Promise<string[]> {
    const ids: string[] = [];
    let cursor = after;
    // Предел: лента, что отдаёт одно и то же, — красный случай, а не цикл.
    for (let turn = 0; turn < DRAIN_PAGES; turn++) {
      const page = await this.page(cursor, app);
      ids.push(...idsOf(page));
      if (page.events.length === 0) return ids;
      cursor = page.next;
    }
    throw new Error(`лента не кончилась за ${DRAIN_PAGES} страниц`);
  }
}

function idsOf(page: Page): string[] {
  return page.events.map(({ envelope }) => (envelope as EventEnvelope).eventId);
}

const uuids = (...ids: number[]): string[] => ids.map((n) => testUuid(n));

const range = (from: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => from + i);

const SCENARIOS: readonly (readonly [string, (s: Stage) => Promise<void>])[] = [
  [
    '1 первое подключение — событий нет, next — конец ленты',
    async (s) => {
      await s.send('all', 10, 11);
      const page = await s.page();
      expect(page.events).toEqual([]);
      expect(page.next?.eventId).toBe(testUuid(11));
      await s.send('all', 12);
      expect(await s.drain(page.next)).toEqual(uuids(12));
    },
  ],
  [
    '2 пустая лента: next — null, первое событие после него приходит',
    async (s) => {
      expect(await s.page()).toEqual({ kind: 'page', events: [], next: null });
      expect(await s.page(null)).toEqual({
        kind: 'page',
        events: [],
        next: null,
      });
      await s.send('all', 10);
      expect(await s.drain(null)).toEqual(uuids(10));
    },
  ],
  [
    '2а номера — целые с 1',
    async (s) => {
      await s.send('all', 10, 11);
      const { events } = await s.page(null);
      const seqs = events.map((e) => e.seq);
      expect(seqs.every((n) => Number.isSafeInteger(n) && n >= 1)).toBe(true);
      expect(seqs).toHaveLength(2);
    },
  ],
  [
    '3 порядок записи, страницы без пропусков и повторов',
    async (s) => {
      const ids = range(100, FEED_PAGE_EVENTS * 2 + 50);
      await s.send('all', ...ids);
      const first = await s.page(null);
      expect(first.events).toHaveLength(FEED_PAGE_EVENTS);
      expect(first.next).toEqual({
        seq: first.events.at(-1)?.seq ?? -1,
        eventId: idsOf(first).at(-1) ?? '',
      });
      expect(await s.drain()).toEqual(uuids(...ids));
      const end = await s.head();
      expect(await s.page(end)).toEqual({
        kind: 'page',
        events: [],
        next: end,
      });
    },
  ],
  [
    '4 партия — целиком или никак',
    async (s) => {
      await s.send('all', 10);
      const broken = s.envelope(12, { size: 1n });
      await expect(s.append([s.envelope(11), broken])).rejects.toThrow();
      expect(await s.drain()).toEqual(uuids(10));
      await s.send('all', 13);
      expect(await s.drain()).toEqual(uuids(10, 13));
    },
  ],
  [
    '5 номер виден только после меньших',
    async (s) => {
      const written = range(10, 30).map((n) => s.send('all', n));
      const seen: number[] = [];
      let cursor: FeedCursor | null = null;
      for (let turn = 0; turn < 40; turn++) {
        const page: Page = await s.page(cursor);
        seen.push(...page.events.map((e) => e.seq));
        cursor = page.next;
      }
      await Promise.all(written);
      seen.push(...(await s.page(cursor)).events.map((e) => e.seq));
      expect(seen).toHaveLength(30);
      expect(seen).toEqual(seen.toSorted((a, b) => a - b));
    },
  ],
  [
    '6 запись во время чтения не проходит мимо next',
    async (s) => {
      await s.send('all', 10);
      const [page] = await Promise.all([s.page(null), s.send('all', 11)]);
      const seen = [...idsOf(page), ...(await s.drain(page.next))];
      expect(seen).toEqual(uuids(10, 11));
    },
  ],
  [
    '7 чужой адресат не отдан, next прошёл мимо него',
    async (s) => {
      await s.send({ app: APP }, 10);
      await s.send({ app: 'бот' }, 11);
      const page = await s.page(null);
      expect(idsOf(page)).toEqual(uuids(10));
      expect(page.next?.eventId).toBe(testUuid(11));
      expect(await s.drain(page.next)).toEqual([]);
      expect(await s.drain(null, 'бот')).toEqual(uuids(11));
    },
  ],
  [
    "8 'all' получают все",
    async (s) => {
      await s.send('all', 10);
      expect(await s.drain(null, APP)).toEqual(uuids(10));
      expect(await s.drain(null, 'бот')).toEqual(uuids(10));
    },
  ],
  [
    '8а { app: "all" } — приложение с таким именем, а не все',
    async (s) => {
      await s.send({ app: 'all' }, 10);
      expect(await s.drain(null, 'all')).toEqual(uuids(10));
      expect(await s.drain(null, APP)).toEqual([]);
    },
  ],
  [
    '9 конверт равен отданному после JSON',
    async (s) => {
      const sent = s.envelope(10, {
        title: 'Задача «ё» 🙂',
        nested: { list: [1, null, true] },
        gone: undefined,
      });
      await s.append([sent]);
      const page = await s.page(null);
      expect(page.events.map((e) => e.envelope)).toStrictEqual([
        JSON.parse(JSON.stringify(sent)),
      ]);
    },
  ],
  [
    '10 тот же вопрос — тот же ответ',
    async (s) => {
      await s.send('all', 10, 11);
      const first = await s.page(null);
      expect(await s.page(null)).toEqual(first);
    },
  ],
  [
    '11 неизвестный номер — lost с концом ленты',
    async (s) => {
      await s.send('all', 10);
      const head = await s.head();
      const ahead = { seq: head.seq + 5, eventId: head.eventId };
      expect(await s.read(ahead)).toEqual({ kind: 'lost', head });
    },
  ],
  [
    '12 другой eventId под тем же номером — lost',
    async (s) => {
      await s.send('all', 10);
      const head = await s.head();
      const other = { seq: head.seq, eventId: testUuid(99) };
      expect(await s.read(other)).toEqual({ kind: 'lost', head });
    },
  ],
  [
    '12а лента пуста, а закладка есть — lost с head null',
    async (s) => {
      const gone = { seq: 3, eventId: testUuid(3) };
      expect(await s.read(gone)).toEqual({ kind: 'lost', head: null });
    },
  ],
  [
    '13 отставание дальше срока — lost, и для «было пусто»',
    async (s) => {
      await s.send('all', 10);
      const first = await s.head();
      await s.send('all', 11);
      s.now += FEED_RETENTION_MS + 1;
      await s.send('all', 12);
      const head = await s.head();
      expect(await s.read(first)).toEqual({ kind: 'lost', head });
      expect(await s.read(null)).toEqual({ kind: 'lost', head });
    },
  ],
  [
    '13а ровно срок — событие ещё в ленте',
    async (s) => {
      await s.send('all', 10);
      s.now += FEED_RETENTION_MS;
      await s.send('all', 11);
      expect(await s.drain(null)).toEqual(uuids(10, 11));
    },
  ],
  [
    '14 тихая лента: последнее старше срока, пришло новое — оно, а не lost',
    async (s) => {
      await s.send('all', 10);
      const last = await s.head();
      s.now += FEED_RETENTION_MS * 3;
      await s.send('all', 11);
      expect(await s.drain(last)).toEqual(uuids(11));
    },
  ],
  [
    '14а пустая партия ничего не записывает и не чистит',
    async (s) => {
      await s.send('all', 10);
      const head = await s.head();
      s.now += FEED_RETENTION_MS + 1;
      await s.append([]);
      expect(await s.drain(null)).toEqual(uuids(10));
      expect(await s.head()).toEqual(head);
    },
  ],
  [
    '15 номер после чистки не повторяется',
    async (s) => {
      const seqs: number[] = [];
      for (const n of [10, 11, 12]) {
        await s.send('all', n);
        seqs.push((await s.head()).seq);
        s.now += FEED_RETENTION_MS + 1;
      }
      expect(new Set(seqs).size).toBe(3);
      expect(seqs).toEqual(seqs.toSorted((a, b) => a - b));
    },
  ],
  [
    '16 большая страница режется по объёму, но не меньше одного события',
    async (s) => {
      const text = 'ю'.repeat(FEED_PAGE_BYTES / 8);
      const huge = 'x'.repeat(FEED_PAGE_BYTES + 1);
      await s.append(range(10, 5).map((n) => s.envelope(n, { text })));
      await s.append([s.envelope(20, { huge }), s.envelope(21)]);
      const first = await s.page(null);
      // Ю — два байта: три события по четверти мебибайта, четвёртое не влезло.
      expect(idsOf(first)).toEqual(uuids(10, 11, 12));
      expect(first.next?.eventId).toBe(testUuid(12));
      const second = await s.page(first.next);
      expect(idsOf(second)).toEqual(uuids(13, 14));
      const third = await s.page(second.next);
      expect(idsOf(third)).toEqual(uuids(20));
      expect(await s.drain(third.next)).toEqual(uuids(21));
    },
  ],
  [
    '16а конверты ровно в предел объёма — на одной странице',
    async (s) => {
      const sized = (n: number, bytes: number) => {
        const bare = JSON.stringify(s.envelope(n, { text: '' }));
        const pad = bytes - new TextEncoder().encode(bare).byteLength;
        return s.envelope(n, { text: 'x'.repeat(pad) });
      };
      const half = FEED_PAGE_BYTES / 2;
      await s.append([sized(10, half), sized(11, half), s.envelope(12)]);
      expect(idsOf(await s.page(null))).toEqual(uuids(10, 11));
    },
  ],
  [
    '17 порядок записи — порядок вызовов, и при занятом хранилище',
    async (s) => {
      const release = s.busy?.();
      const written: Promise<void>[] = [];
      for (const n of range(10, 5)) {
        written.push(s.send('all', n));
        // Разнести вызовы во времени: без очереди поздний обгоняет ранний.
        if (release) await Bun.sleep(15);
      }
      release?.();
      await Promise.all(written);
      expect(await s.drain()).toEqual(uuids(...range(10, 5)));
    },
  ],
];

/**
 * Контракт порта ленты: один набор на память, SQLite и чтение по сети.
 * `scenarios()` — для проверки мутантами, `describe()` регистрирует их.
 */
export function eventFeedContract(kit: EventFeedKit): {
  describe(): void;
  scenarios(): readonly EventFeedScenario[];
} {
  const scenarios = (): readonly EventFeedScenario[] =>
    SCENARIOS.map(([name, run]) => ({
      name,
      run: async (dir) => {
        const stage = new Stage(kit, dir);
        try {
          await run(stage);
        } finally {
          await stage.close();
        }
      },
    }));
  return {
    scenarios,
    describe(): void {
      suite(kit.name, () => {
        const dir = useTempDir('event-feed-contract-');
        for (const scenario of scenarios()) {
          it(scenario.name, () => scenario.run(dir()));
        }
      });
    },
  };
}
