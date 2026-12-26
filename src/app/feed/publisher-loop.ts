import * as v from 'valibot';
import type { AnyEventDef } from '#core/domain/events/event-def';
import type { Clock, Logger } from '../context';
import type { EventEnvelope } from '../events/event-envelope';
import { checked, issues } from '../use-case/admission';
import { Bookmark, type Waiting } from './bookmark';
import { EnvelopeSchema } from './envelope-schema';
import { type EventStages, FEED_READER_SOURCE, nameOf } from './event-stages';
import type {
  Feed,
  FeedCursor,
  FeedPage,
  FeedSource,
  Publisher,
  PublisherSign,
} from './feed.types';
import { FeedError } from './feed-error';
import { FeedSourceError } from './feed-source-error';
import { Halted, halting, pause } from './halt';
import {
  FEED_DOWN_MS,
  FEED_FELLED,
  FEED_POLL_MS,
  FEED_RESYNC_MAX_MS,
  FEED_RESYNC_MS,
  FEED_RESYNC_WAIT_MS,
} from './limits';
import { Outage } from './outage';
import { Resync, type ResyncReason } from './resync';

export type FeedTimes = {
  readonly pollMs: number;
  readonly downMs: number;
  readonly resyncWaitMs: number;
  readonly resyncMs: number;
  readonly resyncMaxMs: number;
};

const TIMES: FeedTimes = {
  pollMs: FEED_POLL_MS,
  downMs: FEED_DOWN_MS,
  resyncWaitMs: FEED_RESYNC_WAIT_MS,
  resyncMs: FEED_RESYNC_MS,
  resyncMaxMs: FEED_RESYNC_MAX_MS,
};

/** Издатель пропал посреди события: оно ждёт его возвращения. */
class Gone extends Error {
  constructor(readonly why: unknown) {
    super('издатель пропал');
  }
}

/**
 * Цикл одного издателя: место, сверка, опрос, разбор событий. Этапы события
 * исполняет `EventStages`.
 */
export class PublisherLoop {
  private readonly source: FeedSource;
  private readonly bookmark: Bookmark;
  private readonly resync: Resync;
  private readonly times: FeedTimes;
  /** Перерыв в ответах издателя. */
  private readonly outage: Outage;
  /** Неожиданные сбои самого цикла. */
  private readonly faults: Outage;
  /** Незнакомые имена, о которых уже сказано. */
  private readonly unknown = new Set<string>();
  /** `lost` без единой страницы между ними: пишется раз. */
  private losing = false;
  /** Повод `start` уже назначен. */
  private started = false;
  /** Поводы сверке, ждущие записи закладки. */
  private readonly owed = new Set<ResyncReason>();
  /** Запуск издателя, виденный последним. */
  private seenRun: string | undefined;
  /** Сколько раз издатель упал на текущем событии. */
  private felled = 0;
  /** События договора по имени. */
  private readonly events: ReadonlyMap<string, AnyEventDef>;

  constructor(
    private readonly spec: {
      app: string;
      publisher: Publisher;
      /** Шина читателя. */
      feed?: Feed;
      stages: EventStages;
      logger: Logger;
      clock: Clock;
      times?: FeedTimes;
    },
  ) {
    const { publisher, logger, times = TIMES } = spec;
    this.times = times;
    const source =
      publisher.source ?? (publisher.feed ?? spec.feed)?.from(publisher.name);
    if (source === undefined) {
      throw new Error(
        `FeedReader: издатель ${publisher.name}: шина не названа`,
      );
    }
    this.source = source;
    this.bookmark = new Bookmark({
      publisher: publisher.name,
      file: publisher.progress,
      logger,
      clock: spec.clock,
      retryMs: times.downMs,
    });
    this.outage = new Outage(logger, spec.clock);
    this.faults = new Outage(logger, spec.clock);
    this.resync = new Resync({
      publisher: publisher.name,
      run: publisher.resync,
      logger,
      clock: spec.clock,
      times,
    });
    this.events = new Map(
      publisher.modules.flatMap((m) =>
        m.aggregates.flatMap((a) =>
          Object.values(a.events).map((e) => [e.name, e] as const),
        ),
      ),
    );
  }

  /** Читает, пока не остановят. */
  async run(stopped: AbortSignal): Promise<void> {
    const waiting = { stopped, retry: true };
    this.resync.enter(waiting);
    try {
      while (!stopped.aborted) {
        let delay: number;
        try {
          delay = await this.step(waiting);
        } catch (error) {
          if (error instanceof Halted) return;
          this.broken(error);
          delay = this.times.downMs;
        }
        if (delay > 0) await pause(delay, stopped);
      }
    } finally {
      this.resync.leave();
      await this.bookmark.close();
    }
  }

  /** Дочитывает до конца без пауз и ждёт сверку. */
  async drain(stopped: AbortSignal): Promise<void> {
    const waiting = { stopped, retry: false };
    this.resync.enter(waiting);
    try {
      while ((await this.step(waiting)) === 0);
      await halting(this.resync.settled(), stopped);
    } catch (error) {
      if (!(error instanceof Halted)) throw error;
    } finally {
      this.resync.leave();
      await this.bookmark.close();
    }
  }

  /** Один опрос и разбор страницы; ответ — пауза перед следующим. */
  private async step(waiting: Waiting): Promise<number> {
    const { stopped } = waiting;
    await this.bookmark.open(waiting);
    const cursor = this.bookmark.cursor;
    if (cursor !== undefined) this.oweStart();
    this.announce();
    let page: FeedPage;
    try {
      page = await this.read(cursor, stopped);
    } catch (error) {
      if (error instanceof Halted) throw error;
      this.missed(error);
      // Ленты может не быть долго, а сверка пройдёт и без неё; место запишем —
      // `returned` сверит ещё раз.
      this.oweStart();
      this.announce();
      return this.times.downMs;
    }
    const { name } = this.spec.publisher;
    this.notice(page.publisher);
    const returned = this.outage.over(
      `События издателя ${name} снова приходят`,
      { publisher: name },
    );
    if (cursor === undefined || page.kind === 'lost') {
      if (cursor === undefined) this.oweStart();
      else this.owed.add('lost');
      if (returned) this.owed.add('returned');
      const delay = await this.place(page, cursor, waiting);
      this.announce();
      this.recovered();
      return delay;
    }
    if (returned) this.owed.add('returned');
    this.announce();
    this.losing = false;
    let odd = false;
    for (const { seq, envelope } of page.events) {
      if (stopped.aborted) throw new Halted();
      // Чужой порт может вернуть прочитанное: реакции повторились бы.
      if (seq <= (this.bookmark.cursor?.seq ?? 0)) continue;
      await halting(this.resync.settled(), stopped);
      try {
        const signed = page.publisher !== undefined;
        if (!(await this.take(seq, envelope, waiting, signed))) odd = true;
      } catch (error) {
        if (!(error instanceof Gone)) throw error;
        // Закладка на месте: событие вернётся с того же этапа.
        this.missed(error.why);
        return this.times.downMs;
      }
      this.announce();
    }
    const grew = (page.next?.seq ?? 0) > (cursor?.seq ?? 0);
    if ((page.next?.seq ?? 0) > (this.bookmark.cursor?.seq ?? 0)) {
      // Место после не-конверта не ждёт: после падения он прошёл бы снова.
      if (odd) await this.bookmark.moveTo(page.next, waiting);
      else await this.bookmark.shift(page.next, waiting);
    }
    this.recovered();
    return grew ? 0 : this.times.pollMs;
  }

  /**
   * Новый запуск — повод сверке и без пропажи: издатель мог перезапуститься
   * быстрее, чем шина заметит молчание.
   */
  private notice(sign: PublisherSign | undefined): void {
    if (sign === undefined) return;
    if (this.seenRun !== undefined && this.seenRun !== sign.run) {
      this.owed.add('returned');
    }
    this.seenRun = sign.run;
  }

  /**
   * Почему пропустить реакцию. Издатель устоял с прежним запуском — больна она
   * сама. Перезапущен — сверка и повторы с начала, пропал — событие ждёт его; но
   * не без конца: ронять его может она.
   */
  private async giveUp(
    error: string,
    waiting: Waiting,
  ): Promise<string | undefined> {
    const ran = this.seenRun;
    const fell = () => {
      this.felled += 1;
      return this.felled >= FEED_FELLED;
    };
    const deadly = `издатель упал на событии ${FEED_FELLED} раз: ${error}`;
    try {
      await this.standing(waiting);
    } catch (gone) {
      if (gone instanceof Gone && fell()) return deadly;
      throw gone;
    }
    if (this.seenRun === ran) return error;
    if (fell()) return deadly;
    this.announce();
    await halting(this.resync.settled(), waiting.stopped);
    return undefined;
  }

  /**
   * Ждёт, пока издатель не устоит: отметка сменилась дважды при одном запуске.
   * Одной мало: посланную до смерти шина могла записать после. Отправитель шлёт
   * по одной, поэтому вторая послана уже после вопроса. `catchUp` не ждёт.
   */
  private async standing({ stopped, retry }: Waiting): Promise<void> {
    let last = await this.sign(stopped);
    let changes = 0;
    while (retry && last !== undefined && changes < 2) {
      await pause(this.times.pollMs, stopped);
      const now = await this.sign(stopped);
      if (now?.run !== last.run) changes = 0;
      else if (now.mark !== last.mark) changes += 1;
      last = now;
    }
  }

  /** Отметка издателя сейчас; пропал — `Gone`. */
  private async sign(stopped: AbortSignal): Promise<PublisherSign | undefined> {
    let page: FeedPage;
    try {
      page = await this.read(undefined, stopped);
    } catch (error) {
      if (error instanceof Halted) throw error;
      throw new Gone(error);
    }
    this.notice(page.publisher);
    return page.publisher;
  }

  private oweStart(): void {
    if (this.started) return;
    this.started = true;
    this.owed.add('start');
  }

  /** Поводы — сверке набором; зовётся, только когда закладка записана. */
  private announce(): void {
    this.resync.need([...this.owed]);
    this.owed.clear();
  }

  /**
   * Причина — словами отвечающего: лежать могла шина, а не издатель. Настройка
   * и непомерный запрос — `error`, всё прочее, в том числе чужое, — `warn`.
   */
  private missed(error: unknown): void {
    const { name } = this.spec.publisher;
    const known =
      error instanceof FeedError || error instanceof FeedSourceError
        ? error
        : undefined;
    const reason = known?.reason ?? nameOf(error);
    this.outage.failed(
      known === undefined || known.kind === 'unavailable' ? 'warn' : 'error',
      `События издателя ${name} не приходят: ${reason}`,
      { publisher: name, reason },
    );
  }

  /** Неожиданное не должно молча остановить цикл. */
  private broken(error: unknown): void {
    const { name } = this.spec.publisher;
    this.faults.failed(
      'error',
      `Сбой чтения издателя ${name}: ${nameOf(error)}`,
      { publisher: name, error: nameOf(error) },
    );
  }

  /** Шаг прошёл целиком — полоса сбоев кончилась. */
  private recovered(): void {
    const { name } = this.spec.publisher;
    this.faults.over(`Чтение издателя ${name} снова идёт`, { publisher: name });
  }

  /** Остановка не ждёт запроса, а его поздний исход не виден. */
  private async read(
    cursor: FeedCursor | null | undefined,
    stopped: AbortSignal,
  ): Promise<FeedPage> {
    const { app } = this.spec;
    if (stopped.aborted) throw new Halted();
    const work = (async () => this.source.read(app, cursor))();
    return halting(work, stopped);
  }

  /**
   * Первое подключение и `lost`: встаём на конец ленты. Читать сразу незачем,
   * а чужой порт может отвечать `lost` без конца.
   */
  private async place(
    page: FeedPage,
    cursor: FeedCursor | null | undefined,
    waiting: Waiting,
  ): Promise<number> {
    if (cursor !== undefined && !this.losing) {
      const { name } = this.spec.publisher;
      this.losing = true;
      this.spec.logger.warn(
        FEED_READER_SOURCE,
        `Место в ленте издателя ${name} не нашлось: встаём на конец`,
        { publisher: name },
      );
    }
    const head = page.kind === 'lost' ? page.head : page.next;
    await this.bookmark.moveTo(head, waiting);
    return this.times.pollMs;
  }

  /** Одно событие: разбор, этапы, закладка на него; `false` — не конверт. */
  private async take(
    seq: number,
    raw: unknown,
    waiting: Waiting,
    signed: boolean,
  ): Promise<boolean> {
    const { publisher, logger } = this.spec;
    const parsed = v.safeParse(EnvelopeSchema, raw);
    if (!parsed.success) {
      logger.error(
        FEED_READER_SOURCE,
        `Издатель ${publisher.name}: под номером ${seq} не конверт события, пропущено`,
        { publisher: publisher.name, seq },
      );
      this.owed.add('skipped');
      return false;
    }
    const envelope: EventEnvelope = parsed.output;
    await this.handle(envelope, waiting, signed);
    this.felled = 0;
    await this.bookmark.moveTo({ seq, eventId: envelope.eventId }, waiting);
    return true;
  }

  private async handle(
    envelope: EventEnvelope,
    waiting: Waiting,
    signed: boolean,
  ): Promise<void> {
    const def = this.events.get(envelope.name);
    if (def === undefined) return this.skipUnknown(envelope);
    const payload = this.payloadOf(def, envelope);
    if (payload === undefined) return;
    await this.spec.stages.run({
      publisher: this.spec.publisher.name,
      envelope: { ...envelope, payload: payload.value },
      marks: this.bookmark.marks(envelope.eventId, waiting),
      skipped: () => this.owed.add('skipped'),
      pauses: waiting.retry,
      stopped: waiting.stopped,
      // Лента одного издателя отметки не даёт: спрашивать некого.
      ...(signed && {
        giveUp: (error: string) => this.giveUp(error, waiting),
      }),
    });
  }

  /** Прежняя версия не поймёт его и сверкой: повода нет. */
  private skipUnknown({ name, eventId }: EventEnvelope): void {
    if (this.unknown.has(name)) return;
    this.unknown.add(name);
    const publisher = this.spec.publisher.name;
    this.spec.logger.warn(
      FEED_READER_SOURCE,
      `Незнакомое событие ${name} издателя ${publisher}: пропускается`,
      { publisher, event: name, eventId },
    );
  }

  /** Поля по схеме события, лишние срезаны; `undefined` — событие пропущено. */
  private payloadOf(
    def: AnyEventDef,
    { name, eventId, payload }: EventEnvelope & { payload: unknown },
  ): { value: object } | undefined {
    const publisher = this.spec.publisher.name;
    let paths: string[];
    try {
      const parsed = checked(def.payload, payload);
      if (parsed.success) return { value: parsed.output as object };
      paths = issues(def.payload, parsed).map(({ path }) => path);
    } catch (error) {
      paths = [nameOf(error)];
    }
    this.spec.logger.error(
      FEED_READER_SOURCE,
      `Событие ${name} издателя ${publisher} не по схеме, пропущено: ${paths.join(', ')}`,
      { publisher, event: name, eventId, paths },
    );
    this.owed.add('skipped');
    return undefined;
  }
}
