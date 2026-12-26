import { expect, it, describe as suite } from 'bun:test';
import type { Clock, Logger } from '../app/context';
import type { EventEnvelope } from '../app/events/event-envelope';
import type {
  Audience,
  Feed,
  FeedBatch,
  FeedCursor,
  FeedPage,
  FeedReceipt,
} from '../app/feed/feed.types';
import { FeedError } from '../app/feed/feed-error';
import {
  FEED_EVENT_BYTES,
  FEED_PAGE_BYTES,
  FEED_RETENTION_MS,
  FEED_RUN_MS,
  FEED_SILENT_MS,
} from '../app/feed/limits';
import { TEST_NOW } from './app-context';
import { type EventFeedKit, eventFeedContract } from './event-feed-contract';
import { MemoryLogger } from './memory-logger';
import { type TempDir, useTempDir } from './temp-dir';
import { testUuid } from './test-uuid';

/** Открытая шина одного случая. */
export type FeedHandle = {
  readonly feed: Feed;
  /** Занять хранилище чужой записью; возвращает отпускание. */
  readonly busy?: () => () => void;
  /** Освободить открытое — после случая, и упавшего тоже. */
  readonly close?: () => void | Promise<void>;
};

export type FeedKit = {
  readonly name: string;
  open(spec: {
    readonly dir: TempDir;
    readonly clock: Clock;
    readonly logger: Logger;
  }): FeedHandle;
};

export type FeedScenario = {
  readonly name: string;
  run(dir: TempDir): Promise<void>;
};

type Page = Extract<FeedPage, { kind: 'page' }>;
type Item = FeedBatch['events'][number];

const APP = 'школа';
const PUB = 'магазин';
const OTHER = 'склад';
const RUN = 'run-1';

/**
 * Случаи порта читателя — поверх одного издателя: `append` — партия, чтение —
 * после отметки, чтобы издатель не молчал, пока случай двигает часы.
 */
function asEventFeed(kit: FeedKit): EventFeedKit {
  return {
    name: kit.name,
    open: ({ dir, clock }) => {
      const handle = kit.open({ dir, clock, logger: new MemoryLogger() });
      const send = (events: FeedBatch['events']) =>
        handle.feed.send(PUB, { run: RUN, events });
      return {
        feed: {
          append: async (entries) => {
            const { refused } = await send(
              entries.map((entry) => ({ from: PUB, ...entry })),
            );
            for (const { reason } of refused) throw new Error(reason);
          },
          read: async (app, after) => {
            await send([]);
            // Отметку издателя смотрят свои случаи шины.
            const { publisher: _, ...page } = await handle.feed
              .from(PUB)
              .read(app, after);
            return page;
          },
        },
        ...(handle.busy && { busy: handle.busy }),
        ...(handle.close && { close: handle.close }),
      };
    },
  };
}

/** Шина одного случая с часами, которые двигает случай. */
class Stage {
  now = TEST_NOW;
  readonly logger = new MemoryLogger();
  private readonly handle: FeedHandle;

  constructor(kit: FeedKit, dir: TempDir) {
    this.handle = kit.open({
      dir,
      clock: () => this.now,
      logger: this.logger,
    });
  }

  get feed(): Feed {
    return this.handle.feed;
  }

  get busy(): FeedHandle['busy'] {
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

  item(n: number, to: Audience = 'all', from = PUB): Item {
    return { from, envelope: this.envelope(n), to };
  }

  /** Партия от `app`; `events` — номера или готовые записи. */
  send(
    events: readonly (number | Item)[] = [],
    {
      app = PUB,
      run = RUN,
      bye = false,
    }: { app?: string; run?: string; bye?: boolean } = {},
  ): Promise<FeedReceipt> {
    return this.feed.send(app, {
      run,
      events: events.map((e) =>
        typeof e === 'number' ? this.item(e, 'all', app) : e,
      ),
      ...(bye && { bye: true as const }),
    });
  }

  read(
    after?: FeedCursor | null,
    { publisher = PUB, app = APP } = {},
  ): Promise<FeedPage> {
    return this.feed.from(publisher).read(app, after);
  }

  async page(
    after?: FeedCursor | null,
    who: { publisher?: string; app?: string } = {},
  ): Promise<Page> {
    const page = await this.read(after, who);
    if (page.kind !== 'page') throw new Error(`лента ответила ${page.kind}`);
    return page;
  }

  /** `eventId` первой страницы с начала журнала. */
  async ids(publisher = PUB): Promise<string[]> {
    return idsOf(await this.page(null, { publisher }));
  }

  async sign(publisher = PUB): Promise<{ run: string; mark: number }> {
    const { publisher: sign } = await this.page(undefined, { publisher });
    if (sign === undefined) throw new Error('на странице нет издателя');
    return sign;
  }

  /** Отказ чтения — вид и причина; прошло — `'отвечает'`. */
  async refusal(
    publisher = PUB,
    app = APP,
    after?: FeedCursor | null,
  ): Promise<string> {
    return refusalOf(this.read(after, { publisher, app }));
  }

  warnings(): string[] {
    return this.logger.records
      .filter((r) => r.level === 'warn')
      .map((r) => r.message);
  }
}

async function refusalOf(call: Promise<unknown>): Promise<string> {
  try {
    await call;
    return 'отвечает';
  } catch (error) {
    if (!(error instanceof FeedError)) throw error;
    return `${error.kind}: ${error.reason}`;
  }
}

function idsOf(page: Page): string[] {
  return page.events.map(({ envelope }) => (envelope as EventEnvelope).eventId);
}

const uuids = (...ids: number[]): string[] => ids.map((n) => testUuid(n));

const UNKNOWN = 'unavailable: ещё не подключался к шине';
const SILENT = 'unavailable: молчит';
const GONE = 'unavailable: остановлен';

/** Конверт, текст JSON которого — ровно `bytes` байт. */
function sized(s: Stage, n: number, bytes: number): EventEnvelope {
  const bare = JSON.stringify(s.envelope(n, { text: '' }));
  const pad = bytes - new TextEncoder().encode(bare).byteLength;
  return s.envelope(n, { text: 'x'.repeat(pad) });
}

/** Что эти случаи портят: значения в причине отказа быть не должно. */
const SECRET = 'Иванова';

type Case = readonly [string, (s: Stage) => Promise<void>];

const OWN: readonly Case[] = [
  [
    '1.4 партия — целиком или никак',
    async (s) => {
      await s.send([10]);
      const broken = {
        ...s.item(12),
        envelope: { ...s.envelope(12), eventId: '' },
      };
      expect(await refusalOf(s.send([11, broken]))).toStartWith('setup: ');
      expect(await s.ids()).toEqual(uuids(10));
      await s.send([13]);
      expect(await s.ids()).toEqual(uuids(10, 13));
    },
  ],
  [
    '1.14а пустая партия не меняет место, но чистит',
    async (s) => {
      await s.send([10]);
      const { next: head } = await s.page();
      s.now += FEED_RETENTION_MS + 1;
      await s.send();
      expect((await s.page()).next).toEqual(head);
      expect(await s.read(null)).toMatchObject({ kind: 'lost', head });
      expect((await s.page(head)).events).toEqual([]);
    },
  ],
  [
    '1.16 большая страница режется по объёму в байтах',
    async (s) => {
      // Ю — два байта: пять событий по 200 КиБ влезают, шестое — нет.
      const text = 'ю'.repeat(100 * 1024);
      await s.send(
        [10, 11, 12, 13, 14, 15].map((n) => ({
          ...s.item(n),
          envelope: s.envelope(n, { text }),
        })),
      );
      const first = await s.page(null);
      expect(idsOf(first)).toEqual(uuids(10, 11, 12, 13, 14));
      expect(first.next?.eventId).toBe(testUuid(14));
      expect(idsOf(await s.page(first.next))).toEqual(uuids(15));
    },
  ],
  [
    '1.16а конверты ровно в предел объёма — на одной странице',
    async (s) => {
      const quarter = FEED_PAGE_BYTES / 4;
      await s.send([
        ...[10, 11, 12, 13].map((n) => ({
          ...s.item(n),
          envelope: sized(s, n, quarter),
        })),
        14,
      ]);
      expect(idsOf(await s.page(null))).toEqual(uuids(10, 11, 12, 13));
    },
  ],
  [
    '2 повтор eventId — одна строка, первая, и не отказ',
    async (s) => {
      const again = (n: number): Item => ({
        ...s.item(n),
        envelope: s.envelope(n, { again: true }),
      });
      expect(await s.send([10, again(10), 11])).toEqual({ refused: [] });
      expect(await s.send([again(10), 12])).toEqual({ refused: [] });
      const page = await s.page(null);
      expect(idsOf(page)).toEqual(uuids(10, 11, 12));
      expect(page.events[0]?.envelope).toEqual(s.envelope(10));
    },
  ],
  [
    '2а eventId другого издателя — отказ, а не молчаливая потеря',
    async (s) => {
      await s.send([10]);
      const receipt = await s.send([20, 10, 21], { app: OTHER });
      expect(receipt).toEqual({
        refused: [
          { eventId: testUuid(10), reason: 'eventId занят другим издателем' },
        ],
      });
      expect(await s.ids(OTHER)).toEqual(uuids(20, 21));
      expect(await s.ids()).toEqual(uuids(10));
    },
  ],
  [
    '3 два издателя: каждому читателю — только его события, место общее',
    async (s) => {
      const other = { app: OTHER };
      await s.send([10]);
      await s.send([20], other);
      await s.send([11]);
      await s.send([21], other);
      const mine = await s.page(null);
      const theirs = await s.page(null, { publisher: OTHER });
      expect(idsOf(mine)).toEqual(uuids(10, 11));
      expect(idsOf(theirs)).toEqual(uuids(20, 21));
      // Конец общий: чужое позади не перечитывается.
      expect(mine.next?.eventId).toBe(testUuid(21));
      expect(theirs.next).toEqual(mine.next);
      // Место под чужим событием — тоже место.
      const [first] = theirs.events;
      const foreign = { seq: first?.seq ?? 0, eventId: testUuid(20) };
      expect(idsOf(await s.page(foreign))).toEqual(uuids(11));
      // Чистит партия с событием, и чужое тоже.
      s.now += FEED_RETENTION_MS + 1;
      await s.send([22], other);
      const from = { publisher: OTHER };
      const own = { seq: mine.events[0]?.seq ?? 0, eventId: testUuid(10) };
      expect((await s.read(own, from)).kind).toBe('lost');
      expect((await s.read(null, from)).kind).toBe('lost');
    },
  ],
  [
    '4 негодные имена и eventId — отказ всей партии без отметки',
    async (s) => {
      await s.send([10]);
      const before = await s.sign();
      const noId = (eventId: unknown): Item => ({
        ...s.item(12),
        envelope: { ...s.envelope(12), eventId: eventId as string },
      });
      const bad: (() => Promise<FeedReceipt>)[] = [
        () => s.send([11, s.item(12, 'all', OTHER)]),
        () => s.send([11], { run: '' }),
        () => s.send([11, noId('')]),
        () => s.send([11, noId(7)]),
        () => s.send([11, noId(undefined)]),
      ];
      for (const send of bad) {
        expect(await refusalOf(send())).toStartWith('setup: ');
      }
      expect(await refusalOf(s.send([], { app: '' }))).toStartWith('setup: ');
      expect(await s.ids()).toEqual(uuids(10));
      expect((await s.sign()).mark).toBe(before.mark);
      // Отказанная партия нового издателя его не объявляет.
      await refusalOf(s.send([noId('')], { app: OTHER }));
      expect(await s.refusal(OTHER)).toBe(UNKNOWN);
    },
  ],
  [
    '5 негодное событие — в refused, прочие приняты по порядку',
    async (s) => {
      const bad = (n: number, change: object): Item => ({
        ...s.item(n),
        ...change,
      });
      const cyclic: Record<string, unknown> = { name: SECRET };
      cyclic.self = cyclic;
      const refused = [
        {
          item: bad(20, {
            envelope: { ...s.envelope(20), occurredAt: SECRET },
          }),
          reason: 'не конверт события',
        },
        // Конвертом они перестают быть в JSON.
        {
          item: bad(30, {
            envelope: { ...s.envelope(30), payload: undefined },
          }),
          reason: 'не конверт события',
        },
        {
          item: bad(31, {
            envelope: {
              ...s.envelope(31),
              occurredAt: Number.POSITIVE_INFINITY,
            },
          }),
          reason: 'не конверт события',
        },
        {
          item: bad(21, {
            envelope: sized(s, 21, FEED_EVENT_BYTES + 1),
          }),
          reason: 'больше 256 КиБ',
        },
        {
          item: bad(22, { envelope: s.envelope(22, { size: 1n }) }),
          reason: 'не записать в JSON',
        },
        {
          item: bad(23, { envelope: s.envelope(23, cyclic) }),
          reason: 'не записать в JSON',
        },
        ...[SECRET, { app: '' }, { app: 7 }, null, {}, { app: APP, x: 1 }].map(
          (to, i) => ({
            item: bad(24 + i, { to }),
            reason: 'незнакомый вид адресата',
          }),
        ),
      ];
      const items = refused.map((r) => r.item);
      const full = bad(12, {
        envelope: sized(s, 12, FEED_EVENT_BYTES),
      });
      const receipt = await s.send([
        ...items.slice(0, 1),
        10,
        ...items.slice(1, -1),
        11,
        full,
        ...items.slice(-1),
      ]);
      expect(receipt.refused).toEqual(
        refused.map(({ item, reason }) => ({
          eventId: item.envelope.eventId,
          reason,
        })),
      );
      expect(await s.ids()).toEqual(uuids(10, 11, 12));
      // Отказано всё — издатель всё равно отметился.
      const { mark } = await s.sign();
      await s.send(items.slice(0, 1));
      expect((await s.sign()).mark).toBe(mark + 1);
    },
  ],
  [
    '6 молчит дольше 30 с, неизвестен, попрощался — отказ, а не пустота',
    async (s) => {
      expect(await s.refusal()).toBe(UNKNOWN);
      await s.send([10]);
      s.now += FEED_SILENT_MS;
      expect(await s.ids()).toEqual(uuids(10));
      s.now += 1;
      expect(await s.refusal()).toBe(SILENT);
      // Проверяется до места: негодная закладка молчащего — не `lost`.
      expect(
        await s.refusal(PUB, APP, { seq: 99, eventId: testUuid(99) }),
      ).toBe(SILENT);
      await s.send();
      expect(await s.ids()).toEqual(uuids(10));
      await s.send([11], { bye: true });
      expect(await s.refusal()).toBe(GONE);
      s.now += FEED_SILENT_MS + 1;
      expect(await s.refusal()).toBe(GONE);
      await s.send();
      expect(await s.ids()).toEqual(uuids(10, 11));
      // Первая же партия — прощальная.
      await s.send([20], { app: OTHER, bye: true });
      expect(await s.refusal(OTHER)).toBe(GONE);
    },
  ],
  [
    '6а часы перевели назад — молчание всё равно видно через 30 с',
    async (s) => {
      await s.send([10]);
      s.now -= 60 * 60_000;
      // Отметка из будущего жизни не доказывает.
      expect(await s.refusal()).toBe(SILENT);
      await s.send();
      s.now += FEED_SILENT_MS;
      expect(await s.refusal()).toBe('отвечает');
      s.now += 1;
      expect(await s.refusal()).toBe(SILENT);
    },
  ],
  [
    '7 отметка растёт с каждой партией, запуск меняет только новый',
    async (s) => {
      await s.send([10]);
      expect(await s.sign()).toEqual({ run: RUN, mark: 1 });
      await s.send();
      await s.send([10]);
      expect(await s.sign()).toEqual({ run: RUN, mark: 3 });
      const next = { run: 'run-2' };
      await s.send([], next);
      expect(await s.sign()).toEqual({ run: 'run-2', mark: 4 });
      // Прощание прежнего — не отметка и не второй отправитель.
      await s.send([], { bye: true });
      expect(await s.sign()).toEqual({ run: 'run-2', mark: 4 });
      // И запуска, которого шина не видела: живого оно не останавливает.
      await s.send([13], { run: 'run-3', bye: true });
      expect(await s.sign()).toEqual({ run: 'run-2', mark: 4 });
      expect(s.warnings()).toEqual([]);
      // Прежний запуск: отметка растёт, запуск не возвращается.
      await s.send();
      await s.send([11]);
      expect(await s.sign()).toEqual({ run: 'run-2', mark: 6 });
      expect(s.warnings()).toEqual([
        `Издатель ${PUB}: отмечаются два отправителя`,
      ]);
      // Его отметка держит издателя живым.
      s.now += FEED_SILENT_MS;
      await s.send();
      s.now += 1;
      expect(await s.sign()).toEqual({ run: 'run-2', mark: 7 });
      // Прощание прежнего не слышно: событие принято, отметки нет.
      await s.send([12], { bye: true });
      expect(await s.sign()).toEqual({ run: 'run-2', mark: 7 });
      expect(await s.ids()).toEqual(uuids(10, 13, 11, 12));
      s.now += FEED_SILENT_MS;
      await s.send([], { bye: true });
      expect(await s.refusal()).toBe(SILENT);
      // Прощание текущего запуска снимает отметка прежнего.
      await s.send([], { ...next, bye: true });
      expect(await s.refusal()).toBe(GONE);
      await s.send();
      expect(await s.sign()).toEqual({ run: 'run-2', mark: 9 });
    },
  ],
  [
    '7а запуск, не отмечавшийся 30 дней, забывается',
    async (s) => {
      await s.send();
      await s.send([], { run: 'run-2' });
      s.now += FEED_RUN_MS;
      await s.send([], { run: 'run-2' });
      await s.send();
      expect((await s.sign()).run).toBe('run-2');
      s.now += FEED_RUN_MS + 1;
      await s.send([], { run: 'run-2' });
      await s.send();
      expect((await s.sign()).run).toBe(RUN);
    },
  ],
  [
    '8 читатель пуст или равен издателю — setup',
    async (s) => {
      await s.send([10]);
      expect(await s.refusal(PUB, PUB)).toStartWith('setup: ');
      expect(await s.refusal(PUB, '')).toStartWith('setup: ');
      // Неверная настройка видна и тогда, когда издателя нет.
      expect(await s.refusal(OTHER, OTHER)).toStartWith('setup: ');
    },
  ],
  [
    '9 издатель есть на странице, на lost и без after',
    async (s) => {
      await s.send([10]);
      const sign = { run: RUN, mark: 1 };
      expect((await s.read()).publisher).toEqual(sign);
      expect((await s.read(null)).publisher).toEqual(sign);
      const gone = { seq: 99, eventId: testUuid(99) };
      const lost = await s.read(gone);
      expect(lost).toMatchObject({ kind: 'lost', publisher: sign });
    },
  ],
  [
    '10 незнакомый адресат принят, предупреждение — раз на имя',
    async (s) => {
      const stranger = (name: string) =>
        `Приложение ${name} ещё не подключалось; проверьте имя`;
      // Читал — и получил отказ; писал.
      await s.refusal(PUB, 'читатель');
      await s.send([], { app: 'писатель' });
      const receipt = await s.send([
        s.item(10, { app: 'читатель' }),
        s.item(11, { app: 'писатель' }),
        s.item(12, { app: PUB }),
        s.item(13, { app: 'незнакомец' }),
        s.item(14, { app: 'незнакомец' }),
      ]);
      expect(receipt).toEqual({ refused: [] });
      await s.send([s.item(15, { app: 'незнакомец' })]);
      expect(s.warnings()).toEqual([stranger('незнакомец')]);
      await s.send([s.item(16, { app: 'чужой' })]);
      expect(s.warnings()).toEqual([stranger('незнакомец'), stranger('чужой')]);
      const page = await s.page(null, { app: 'незнакомец' });
      expect(idsOf(page)).toEqual(uuids(13, 14, 15));
    },
  ],
  [
    '11 занятое хранилище: отказ партии — без отметки',
    async (s) => {
      if (s.busy === undefined) return;
      await s.send([10]);
      const release = s.busy();
      await expect(s.send([11])).rejects.toThrow();
      release();
      expect((await s.sign()).mark).toBe(1);
      expect(await s.ids()).toEqual(uuids(10));
    },
  ],
];

/**
 * Контракт порта шины: случаи порта читателя и свои. `scenarios()` — для
 * проверки мутантами, `describe()` регистрирует их.
 */
export function feedContract(kit: FeedKit): {
  describe(): void;
  scenarios(): readonly FeedScenario[];
} {
  const scenarios = (): readonly FeedScenario[] => [
    ...eventFeedContract(asEventFeed(kit))
      .scenarios()
      // Свои у шины: партия и пустая партия значат другое, а событие больше
      // предела, на котором стоят случаи страницы, шина не берёт.
      .filter(({ name }) => !/^(4|14а|16|16а) /.test(name))
      .map(({ name, run }) => ({ name: `1.${name}`, run })),
    ...OWN.map(([name, run]) => ({
      name,
      run: async (dir: TempDir) => {
        const stage = new Stage(kit, dir);
        try {
          await run(stage);
        } finally {
          await stage.close();
        }
      },
    })),
  ];
  return {
    scenarios,
    describe(): void {
      suite(kit.name, () => {
        const dir = useTempDir('feed-contract-');
        for (const scenario of scenarios()) {
          it(scenario.name, () => scenario.run(dir()));
        }
      });
    },
  };
}
