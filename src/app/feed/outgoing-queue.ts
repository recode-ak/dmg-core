import type { Clock, Logger } from '../context';
import type { EventEnvelope } from '../events/event-envelope';
import { nameOf } from './event-stages';
import type { Audience, FeedRoute, Outgoing, OutgoingMark } from './feed.types';
import { accept } from './feed-batch';
import { routesByName } from './feed-routes';
import { FEED_BATCH_BYTES, FEED_BATCH_EVENTS } from './limits';
import { Outage } from './outage';
import { byteLength } from './page';

/** Источник записей отправителя в логе. */
export const FEED_SENDER_SOURCE = 'feed-sender';

/** База с её маршрутами и перерывом. */
type Base = {
  readonly store: Outgoing;
  readonly routes: ReadonlyMap<string, FeedRoute>;
  /** Модули базы — имя в записях о её сбое. */
  readonly modules: string;
  readonly outage: Outage;
  /** `performance.now()`, до которого цикл её не берёт: недавно отказала. */
  heldUntil: number;
};

/** База не прочиталась или не отметилась. */
export type Fault = { readonly base: Base; readonly error: unknown };

/** Ждущие базы и сколько из них разобрано. */
type Head = {
  readonly base: Base;
  readonly events: readonly EventEnvelope[];
  next: number;
};

/** Событие партии, готовое уйти. */
export type Parcel = {
  readonly base: Base;
  readonly envelope: EventEnvelope;
  readonly to: Audience;
};

/** Отметка и то, что нужно записи об отказе. */
export type Verdict = OutgoingMark & {
  readonly base: Base;
  readonly name: string;
};

export type Taken = {
  readonly batch: readonly Parcel[];
  /** Исходы, что от шины не зависят. */
  readonly aside: readonly Verdict[];
  /** Хоть в одной базе что-то ждало. */
  readonly waited: boolean;
  /** Базы, что не прочитались. */
  readonly faults: readonly Fault[];
};

/** Что ждёт в базах: партия по порядку, исходы до отправки и отметки. */
export class OutgoingQueue {
  private readonly bases: readonly Base[];

  private readonly app: string;
  private readonly logger: Logger;

  constructor(
    spec: {
      app: string;
      stores: readonly Outgoing[];
      logger: Logger;
      clock: Clock;
    },
    private readonly downMs: number,
  ) {
    const { app, stores, logger, clock } = spec;
    this.app = app;
    this.logger = logger;
    this.bases = stores.map((store) => ({
      store,
      modules: store.modules.map((m) => m.name).join(', '),
      outage: new Outage(logger, clock, FEED_SENDER_SOURCE),
      routes: routesOf(store),
      heldUntil: 0,
    }));
  }

  /**
   * Партия не больше `limit`: из первых ждущих баз каждый раз самое раннее,
   * поровну — базы, названной раньше; внутри базы — по номеру. Отказавшая база
   * пропускается до конца своей паузы; `all` — берутся все.
   */
  async take(limit: number, all: boolean): Promise<Taken> {
    const heads: Head[] = [];
    const faults: Fault[] = [];
    for (const base of this.bases) {
      if (!all && performance.now() < base.heldUntil) continue;
      try {
        const events = await base.store.pending(FEED_BATCH_EVENTS);
        if (events.length === 0) this.recovered(base);
        heads.push({ base, events, next: 0 });
      } catch (error) {
        // Прочие базы идут: иначе молчащим объявили бы всё приложение.
        faults.push(this.held(base, error));
      }
    }
    const batch: Parcel[] = [];
    const aside: Verdict[] = [];
    let bytes = 0;
    for (let head = earliest(heads); head; head = earliest(heads)) {
      const envelope = head.events[head.next] as EventEnvelope;
      const { base } = head;
      const { eventId, name } = envelope;
      const fate = fateOf(base, envelope);
      if ('status' in fate) {
        aside.push({ base, name, eventId, ...fate });
      } else {
        const full = batch.length >= limit;
        if (full || bytes + fate.bytes > FEED_BATCH_BYTES) break;
        bytes += fate.bytes;
        batch.push({ base, envelope, to: fate.to });
      }
      head.next++;
      // За полной страницей могут быть события раньше, чем у соседей.
      const page = head.events.length;
      if (head.next === page && page === FEED_BATCH_EVENTS) break;
    }
    const waited = heads.some((h) => h.events.length > 0);
    return { batch, aside, waited, faults };
  }

  /** Отмечает по базам; отказ — в лог, когда отметка прошла. */
  async mark(verdicts: readonly Verdict[]): Promise<Fault[]> {
    const faults: Fault[] = [];
    for (const base of this.bases) {
      const own = verdicts.filter((v) => v.base === base);
      if (own.length === 0) continue;
      try {
        await base.store.mark(
          own.map(({ eventId, status, reason }) => ({
            eventId,
            status,
            ...(reason === undefined ? {} : { reason }),
          })),
        );
      } catch (error) {
        faults.push(this.held(base, error));
        continue;
      }
      this.recovered(base);
      for (const { status, reason, name, eventId } of own) {
        if (status !== 'refused') continue;
        this.logger.error(
          FEED_SENDER_SOURCE,
          `Событие ${name} не отдано: ${reason}`,
          { event: name, eventId, reason },
        );
      }
    }
    return faults;
  }

  /** Сбои баз — в лог, по паре записей на перерыв. */
  report(faults: readonly Fault[]): void {
    const { app } = this;
    for (const { base, error } of faults) {
      const { modules } = base;
      const reason = error instanceof Error ? error.message : String(error);
      base.outage.failed(
        'error',
        `Исходящие ${modules} не читаются или не отмечаются: ${reason}`,
        { app, modules, reason },
      );
    }
  }

  /** Без паузы она заняла бы партии теми же событиями, а чтение — ожиданием. */
  private held(base: Base, error: unknown): Fault {
    base.heldUntil = performance.now() + this.downMs;
    return { base, error };
  }

  private recovered({ modules, outage }: Base): void {
    outage.over(`Исходящие ${modules} снова в порядке`, {
      app: this.app,
      modules,
    });
  }
}

/** Маршруты базы по имени события; не отдающая ничего — без них. */
export function routesOf({
  outgoing,
}: Outgoing): ReadonlyMap<string, FeedRoute> {
  return outgoing === undefined
    ? new Map()
    : routesByName('FeedSender', outgoing.modules, outgoing.routes);
}

function earliest(heads: readonly Head[]): Head | undefined {
  let found: Head | undefined;
  let at = 0;
  for (const head of heads) {
    const event = head.events[head.next];
    if (event === undefined) continue;
    // Первое берётся и без времени: его отвергнет сверка конверта.
    if (found === undefined || event.occurredAt < at) {
      found = head;
      at = event.occurredAt;
    }
  }
  return found;
}

/** Исход до отправки либо адресат и вес конверта. */
function fateOf(
  { routes }: Base,
  envelope: EventEnvelope,
):
  | { status: 'own' }
  | { status: 'refused'; reason: string }
  | { to: Audience; bytes: number } {
  const route = routes.get(envelope.name);
  if (route === undefined) return { status: 'own' };
  let to: Audience | null;
  try {
    to = route.to === 'all' ? 'all' : route.to(envelope);
  } catch (error) {
    return { status: 'refused', reason: `маршрут бросил ${nameOf(error)}` };
  }
  if (to === null) return { status: 'own' };
  const accepted = accept(envelope, to);
  if (typeof accepted === 'string') {
    return { status: 'refused', reason: accepted };
  }
  return { to, bytes: byteLength(accepted.envelope) };
}
