import type { Logger } from '../context';
import type { EventEnvelope } from '../events/event-envelope';
import type { Outbox } from '../events/outbox';
import { Lock } from '../uow/lock';
import type { ModuleStore } from '../uow/repository';
import { nameOf } from './event-stages';
import type { Outgoing } from './feed.types';
import { quietly } from './quietly';

/** Источник записей в логгере. */
const SOURCE = 'stored-outbox';

/** Файл исходящих: запись партии и то, чьи события он держит. */
type OutgoingStore = ModuleStore & Pick<Outgoing, 'modules' | 'outgoing'>;

/**
 * Outbox приложения с модулями без базы: события модулей файла — в файл
 * исходящих (оттуда их относит `FeedSender`), затем вся партия — в `next`,
 * что бы ни случилось с файлом. `next` операций приложения не ждёт: вложенный
 * `put` встал бы в ту же очередь. Файл — отдельный от базы репозитория.
 * @see docs/reference/transport-bus.md
 */
export class StoredOutbox implements Outbox {
  private readonly store: OutgoingStore;
  private readonly next: Outbox;
  private readonly logger: Logger;
  /** Имена событий модулей файла: прочие — не его. */
  private readonly events: ReadonlySet<string>;
  /** `next` — в порядке вызовов `put`: ожидание файла их не меняет местами. */
  private readonly order = new Lock();

  constructor(spec: {
    store: OutgoingStore;
    next: Outbox;
    logger: Logger;
  }) {
    const { modules, outgoing } = spec.store;
    if (outgoing === undefined) {
      const names = modules.map((m) => m.name).join(', ');
      throw new Error(
        `StoredOutbox: файл исходящих ${names} открыт без outgoing`,
      );
    }
    this.store = spec.store;
    this.next = spec.next;
    this.logger = spec.logger;
    this.events = new Set(
      modules.flatMap((m) =>
        m.aggregates.flatMap((a) => Object.values(a.events).map((e) => e.name)),
      ),
    );
  }

  async put(envelopes: readonly EventEnvelope[]): Promise<void> {
    const own = envelopes.filter(
      (e) => this.events.has(e.name) && this.writable(e),
    );
    // В файл — сразу: в очереди сроки ожидания сложились бы.
    const stored = own.length > 0 ? this.write(own) : undefined;
    await this.order.run(async () => {
      await stored;
      await this.next.put(envelopes);
    });
  }

  /** Не бросает: отвергнутый промис в очереди уронил бы процесс. */
  private async write(own: readonly EventEnvelope[]): Promise<void> {
    try {
      await this.store.commit([], own);
    } catch (error) {
      this.lost('Исходящие не записаны: события не уйдут шине', {
        events: own.map((e) => e.name),
        eventIds: own.map((e) => e.eventId),
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Негодный конверт отнял бы у файла всю партию — отсеивается до записи. */
  private writable(envelope: EventEnvelope): boolean {
    const { name, eventId } = envelope;
    try {
      JSON.stringify(envelope);
      return true;
    } catch (error) {
      this.lost(
        `Событие ${name} не в исходящих: конверт не сериализуется (${nameOf(error)})`,
        { event: name, eventId },
      );
      return false;
    }
  }

  private lost(message: string, meta: Record<string, unknown>): void {
    quietly(() => this.logger.error(SOURCE, message, meta));
  }
}
