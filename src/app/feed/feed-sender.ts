import type { Clock, Logger } from '../context';
import { Lock } from '../uow/lock';
import { nameOf } from './event-stages';
import type { Feed, FeedApi, Outgoing } from './feed.types';
import { FeedError } from './feed-error';
import { pause } from './halt';
import {
  FEED_BATCH_EVENTS,
  FEED_DOWN_MS,
  FEED_MARK_MS,
  FEED_SEND_MS,
} from './limits';
import { Outage } from './outage';
import {
  type Fault,
  FEED_SENDER_SOURCE,
  OutgoingQueue,
  type Parcel,
  routesOf,
  type Verdict,
} from './outgoing-queue';

export type SenderTimes = {
  readonly pollMs: number;
  readonly markMs: number;
  readonly downMs: number;
};

export const SENDER_TIMES: SenderTimes = {
  pollMs: FEED_SEND_MS,
  markMs: FEED_MARK_MS,
  downMs: FEED_DOWN_MS,
};

/** Причина от шины — чужой текст: длиннее не храним. */
const REASON_LENGTH = 200;

/** Что вышло из партии. */
type Offer = {
  /** Шина ответила. */
  readonly sent: boolean;
  readonly verdicts: readonly Verdict[];
  readonly down?: Turn['down'];
};

/** Исход шага. */
type Turn = {
  /** Что-то ждало. */
  readonly waited: boolean;
  /** Шина ответила на партию этого шага. */
  readonly sent: boolean;
  /** Шина не приняла: перерыв. */
  readonly down?: { readonly error: unknown };
  /** Базы, что не прочитались или не отметились. */
  readonly faults: readonly Fault[];
};

/**
 * Относит исходящие баз модулей шине: внутри базы — по порядку, негодное не
 * держит остальных, шина не принимает — события ждут.
 * @see docs/reference/transport-bus.md
 */
export class FeedSender {
  private readonly queue: OutgoingQueue;
  private readonly app: string;
  private readonly feed: Feed;
  private readonly run = crypto.randomUUID();
  /** Шаги и `flush()` — по одному: иначе событие ушло бы дважды. */
  private readonly turns = new Lock();
  /** `performance.now()` последней удачной отправки. */
  private sentAt: number | undefined;
  /** Событий в партии сейчас: падает после `tooLarge`. */
  private limit = FEED_BATCH_EVENTS;
  private readonly halt = new AbortController();
  private running: Promise<void> | undefined;
  private stopping: Promise<void> | undefined;
  /** Отправка была: есть от чего прощаться. */
  private tried = false;
  /** Перерыв в приёме шины. */
  private readonly outage: Outage;
  /** Неожиданные сбои шага. */
  private readonly breakdown: Outage;

  constructor(
    spec: {
      app: string;
      feed: Feed;
      stores: readonly Outgoing[];
      api: Pick<FeedApi, 'defs'>;
      logger: Logger;
      clock: Clock;
    },
    private readonly times: SenderTimes = SENDER_TIMES,
  ) {
    check(spec);
    this.app = spec.app;
    this.feed = spec.feed;
    this.queue = new OutgoingQueue(spec, times.downMs);
    this.outage = new Outage(spec.logger, spec.clock, FEED_SENDER_SOURCE);
    this.breakdown = new Outage(spec.logger, spec.clock, FEED_SENDER_SOURCE);
  }

  /** Запускает цикл; повторный и после `stop()` — исключение. */
  start(): void {
    if (this.running !== undefined || this.halt.signal.aborted) {
      throw new Error('FeedSender: start() — один раз и не после stop()');
    }
    this.running = this.loop(this.halt.signal);
  }

  /** Даёт начатому шагу отметиться в базе и прощается с шиной; не бросает. */
  stop(): Promise<void> {
    this.stopping ??= this.leave();
    return this.stopping;
  }

  /**
   * Отдать всё без пауз и отметиться; сбой шины — наружу. После `stop()` не
   * делает ничего: отметка вернула бы ушедшего.
   */
  flush(): Promise<void> {
    return this.turns.run(async () => {
      const { signal } = this.halt;
      let waited = true;
      let marked = false;
      while (waited && !signal.aborted) {
        const turn = await this.turn(true);
        const failed = turn.down ?? turn.faults[0];
        if (failed) throw failed.error;
        waited = turn.waited;
        marked ||= turn.sent;
      }
      if (!marked && !signal.aborted) await this.send([]);
    });
  }

  private async leave(): Promise<void> {
    this.halt.abort();
    await this.running;
    // За идущим `flush()`: прощание — после последней партии.
    await this.turns.run(async () => {
      if (!this.tried) return;
      try {
        await this.send([], true);
      } catch (error) {
        quietly(() => this.missed(error));
      }
    });
  }

  private async loop(stopped: AbortSignal): Promise<void> {
    while (!stopped.aborted) {
      const delay = await this.turns.run(async () => {
        // Пока ждали очереди, могли остановить.
        if (stopped.aborted) return 0;
        try {
          return await this.step();
        } catch (error) {
          this.broken(error);
          return this.times.downMs;
        }
      });
      await pause(delay, stopped);
    }
  }

  /** Шаг цикла: сбои — в лог; ответ — пауза перед следующим. */
  private async step(): Promise<number> {
    const { down, faults, waited } = await this.turn(false);
    if (down) this.missed(down.error);
    this.queue.report(faults);
    this.breakdown.over('Отправитель снова работает', { app: this.app });
    if (down) return this.times.downMs;
    return waited ? 0 : this.times.pollMs;
  }

  /**
   * Одна партия: разбор баз, отметки до отправки, отправка, отметки после.
   * `all` — и от баз, что недавно отказали.
   */
  private async turn(all: boolean): Promise<Turn> {
    const { batch, aside, waited, faults } = await this.queue.take(
      this.limit,
      all,
    );
    const unmarked = await this.queue.mark(aside);
    const offer = await this.offer(batch);
    unmarked.push(...(await this.queue.mark(offer.verdicts)));
    const { sent, down } = offer;
    return { waited, sent, down, faults: [...faults, ...unmarked] };
  }

  /** Партия или отметка — шине, если пора; ответ — исходы событий. */
  private async offer(batch: readonly Parcel[]): Promise<Offer> {
    const due =
      this.sentAt === undefined ||
      performance.now() - this.sentAt >= this.times.markMs;
    if (batch.length === 0 && !due) return { sent: false, verdicts: [] };
    try {
      return { sent: true, verdicts: await this.deliver(batch) };
    } catch (error) {
      const tooLarge = error instanceof FeedError && error.kind === 'tooLarge';
      // Пустая партия не делится и от деления не уменьшится.
      if (!tooLarge || batch.length === 0) {
        return { sent: false, verdicts: [], down: { error } };
      }
      if (batch.length > 1) {
        this.limit = Math.ceil(batch.length / 2);
        return { sent: false, verdicts: [] };
      }
      const verdicts = batch.map((parcel) =>
        verdictOf(parcel, 'запрос больше предела шины'),
      );
      return { sent: false, verdicts };
    }
  }

  /** Партия — шине; ответ — исходы её событий. */
  private async deliver(batch: readonly Parcel[]): Promise<Verdict[]> {
    const receipt = await this.send(batch);
    if (batch.length > 0) {
      this.limit = Math.min(FEED_BATCH_EVENTS, this.limit * 2);
    }
    const refused = new Map(
      receipt.refused.map((r) => [r.eventId, r.reason] as const),
    );
    return batch.map((parcel) => {
      const reason = refused.get(parcel.envelope.eventId);
      return verdictOf(
        parcel,
        reason === undefined ? undefined : theirs(reason),
      );
    });
  }

  private async send(batch: readonly Parcel[], bye?: true) {
    const { app } = this;
    this.tried = true;
    const receipt = await this.feed.send(app, {
      run: this.run,
      events: batch.map(({ envelope, to }) => ({ from: app, envelope, to })),
      ...(bye === undefined ? {} : { bye }),
    });
    this.sentAt = performance.now();
    this.outage.over('Шина снова принимает события', { app });
    return receipt;
  }

  /** Неожиданное не должно молча остановить цикл. */
  private broken(error: unknown): void {
    quietly(() =>
      this.breakdown.failed('error', `Сбой отправителя: ${nameOf(error)}`, {
        app: this.app,
        error: nameOf(error),
      }),
    );
  }

  /** Настройка — `error`; нет связи и чужое исключение — `warn`. */
  private missed(error: unknown): void {
    const { app } = this;
    const known = error instanceof FeedError ? error : undefined;
    const reason = known?.reason ?? nameOf(error);
    this.outage.failed(
      known === undefined || known.kind === 'unavailable' ? 'warn' : 'error',
      `Шина не принимает события: ${reason}`,
      { app, reason },
    );
  }
}

/** Логгер бросил — писать некуда, а события ждать не должны. */
function quietly(say: () => void): void {
  try {
    say();
  } catch {}
}

/** Без причины — принято. */
function verdictOf(
  { base, envelope: { eventId, name } }: Parcel,
  reason: string | undefined,
): Verdict {
  return reason === undefined
    ? { base, name, eventId, status: 'sent' }
    : { base, name, eventId, status: 'refused', reason };
}

const theirs = (reason: string): string =>
  reason.slice(0, REASON_LENGTH) || 'шина отказала без причины';

const eventsOf = (modules: Outgoing['modules']) =>
  modules.flatMap((m) => m.aggregates.flatMap((a) => Object.values(a.events)));

/** Неверное объявление — исключение сборки. */
function check({
  app,
  stores,
  api,
}: {
  app: string;
  stores: readonly Outgoing[];
  api: Pick<FeedApi, 'defs'>;
}): void {
  const refuse = (text: string): never => {
    throw new Error(`FeedSender: ${text}`);
  };
  if (!app) refuse('пустое имя приложения');
  const seen = new Set<Outgoing>();
  for (const store of stores) {
    if (seen.has(store)) {
      refuse(`база исходящих ${namesOf(store)} названа дважды`);
    }
    seen.add(store);
  }
  const bases = stores.map((store) => ({
    events: new Set(eventsOf(store.modules).map((e) => e.name)),
    gives: store.outgoing !== undefined,
    routes: routesOf(store),
  }));
  // Чужие события (`external`) отдаёт их издатель.
  const own = eventsOf(api.defs.filter((m) => !m.external));
  for (const { name, exposed } of own) {
    if (!exposed) continue;
    const holding = bases.filter((b) => b.events.has(name));
    // База без `outgoing` молча оставила бы событие своим.
    if (holding.length === 0 || holding.some((b) => !b.gives)) {
      refuse(
        `событие ${name} — exposed, а базы с outgoing для него в stores нет`,
      );
    }
    if (holding.some((b) => !b.routes.has(name))) {
      refuse(`событие ${name} — exposed, а маршрута к нему нет`);
    }
  }
}

const namesOf = (store: Outgoing): string =>
  store.modules.map((m) => m.name).join(', ');
