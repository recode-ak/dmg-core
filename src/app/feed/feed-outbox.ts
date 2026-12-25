import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import { SecretSchema } from '#core/kernel/schema/secret-schema';
import type { Logger } from '../context';
import type { EventBus } from '../events/event-bus';
import type { EventEnvelope } from '../events/event-envelope';
import { InProcOutbox, type Outbox } from '../events/outbox';
import { Lock } from '../uow/lock';
import type { Audience, EventFeed, FeedEntry, FeedRoute } from './feed.types';
import { FEED_EVENT_BYTES } from './limits';
import { byteLength } from './page';

/** Источник записей в логгере. */
const SOURCE = 'feed-outbox';

/**
 * Outbox издателя: названное маршрутом — в ленту одной партией, затем вся
 * партия — в свою шину, что бы ни случилось с лентой (запись уже прошла).
 * `modules` — договоры (`external: true`): у каждого их `exposed` события
 * есть маршрут, иначе исключение сборки.
 *
 * Стоит вместо `InProcOutbox`: публикует в шину сам.
 */
export class FeedOutbox implements Outbox {
  private readonly own: InProcOutbox;
  /** Публикации — в порядке вызовов `put`: ожидание ленты их не меняет местами. */
  private readonly order = new Lock();
  private readonly feed: EventFeed;
  private readonly logger: Logger;
  private readonly routes: ReadonlyMap<string, FeedRoute>;

  constructor(spec: {
    bus: EventBus;
    feed: EventFeed;
    logger: Logger;
    modules: readonly AnyModuleDef[];
    routes: readonly FeedRoute[];
  }) {
    this.own = new InProcOutbox(spec.bus);
    this.feed = spec.feed;
    this.logger = spec.logger;
    this.routes = routesByName(spec.modules, spec.routes);
  }

  async put(envelopes: readonly EventEnvelope[]): Promise<void> {
    const entries = envelopes.flatMap((e) => this.entriesOf(e));
    // В ленту — сразу: в очереди сроки ожидания сложились бы.
    const stored = entries.length > 0 ? this.append(entries) : undefined;
    await this.order.run(async () => {
      await stored;
      await this.own.put(envelopes);
    });
  }

  private async append(entries: readonly FeedEntry[]): Promise<void> {
    try {
      await this.feed.append(entries);
    } catch (error) {
      this.logger.error(
        SOURCE,
        'Лента не записана: события не ушли читателям',
        {
          events: entries.map((e) => e.envelope.name),
          eventIds: entries.map((e) => e.envelope.eventId),
          error: error instanceof Error ? error.message : String(error),
        },
      );
    }
  }

  /** Запись ленты для события; пусто — ему в ленту не нужно или нельзя. */
  private entriesOf(envelope: EventEnvelope): FeedEntry[] {
    const route = this.routes.get(envelope.name);
    if (route === undefined) return [];
    let to: Audience | null;
    try {
      to = route.to === 'all' ? route.to : route.to(envelope);
      if (to === null) return [];
      if (to !== 'all' && !to?.app) {
        return this.refuse(envelope, 'маршрут не назвал адресата');
      }
    } catch (error) {
      return this.refuse(envelope, `маршрут бросил ${nameOf(error)}`);
    }
    let size: number;
    try {
      size = byteLength(JSON.stringify(envelope));
    } catch (error) {
      const reason = `конверт не сериализуется (${nameOf(error)})`;
      return this.refuse(envelope, reason);
    }
    if (size > FEED_EVENT_BYTES) {
      return this.refuse(envelope, `больше ${FEED_EVENT_BYTES} байт`);
    }
    return [{ envelope, to }];
  }

  private refuse(envelope: EventEnvelope, reason: string): FeedEntry[] {
    this.logger.error(
      SOURCE,
      `Событие ${envelope.name} не в ленте: ${reason}`,
      {
        event: envelope.name,
        eventId: envelope.eventId,
      },
    );
    return [];
  }
}

/** Только имя: в тексте исключения могут быть значения полей. */
function nameOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

/** Маршруты по имени события; неверное объявление — исключение сборки. */
function routesByName(
  modules: readonly AnyModuleDef[],
  routes: readonly FeedRoute[],
): ReadonlyMap<string, FeedRoute> {
  const refuse = (text: string): never => {
    throw new Error(`FeedOutbox: ${text}`);
  };
  for (const m of modules) {
    if (!m.external) {
      refuse(`модуль ${m.name} — не внешний контракт: нужен external: true`);
    }
  }
  const events = new Set(
    modules.flatMap((m) =>
      m.aggregates.flatMap((a) => Object.values(a.events)),
    ),
  );
  const byName = new Map<string, FeedRoute>();
  for (const route of routes) {
    const { event } = route;
    if (!events.has(event)) refuse(`событие ${event.name} не из modules`);
    if (!event.exposed) refuse(`событие ${event.name} — не exposed`);
    if (byName.has(event.name)) {
      refuse(`событие ${event.name} — два маршрута`);
    }
    if (SecretSchema.of(event.payload)) {
      refuse(`событие ${event.name}: F.secret в ленту не пишется`);
    }
    byName.set(event.name, route);
  }
  for (const event of events) {
    if (event.exposed && !byName.has(event.name)) {
      refuse(`событие ${event.name} — exposed без маршрута`);
    }
  }
  return byName;
}
