import type { AnyEventDef } from '#core/domain/events/event-def';
import type { Logger } from '../context';
import type { EventBus } from './event-bus';
import type { EnvelopeOf, EventEnvelope } from './event-envelope';

type Handler = (envelope: EventEnvelope) => Promise<void>;

type Subscription = { readonly handler: Handler; readonly reaction: boolean };

/** Источник записей шины в логгере. */
const SOURCE = 'event-bus';

/**
 * Шина событий в процессе: доставляет конверт подписчикам по имени события
 * в порядке подписки, не дожидаясь обработчиков. Сбой обработчика
 * (исключение или отказ промиса) уходит в `logger.error` (в `meta` —
 * событие, `eventId`, текст и стек ошибки) и не мешает остальным; `publish` не бросает.
 * `deliver` ждёт всех, кроме реакций, и тоже не бросает.
 */
export class InProcEventBus implements EventBus {
  private readonly handlers = new Map<string, Set<Subscription>>();

  constructor(private readonly logger: Logger) {}

  publish(envelope: EventEnvelope): void {
    for (const { handler } of this.snapshot(envelope.name)) {
      void this.run(handler, envelope);
    }
  }

  async deliver(envelope: EventEnvelope): Promise<void> {
    const runs = this.snapshot(envelope.name)
      .filter(({ reaction }) => !reaction)
      .map(({ handler }) => this.run(handler, envelope));
    await Promise.all(runs);
  }

  subscribe<D extends AnyEventDef>(
    def: D,
    handler: (envelope: EnvelopeOf<D>) => Promise<void>,
    as?: 'reaction',
  ): () => void {
    // Имя события уникально: конверт под этим именем имеет тип def.
    const wrapped: Handler = (envelope) => handler(envelope as EnvelopeOf<D>);
    const set = this.handlers.get(def.name) ?? new Set();
    const subscription = { handler: wrapped, reaction: as === 'reaction' };
    set.add(subscription);
    this.handlers.set(def.name, set);
    return () => {
      set.delete(subscription);
      // Пустой набор не держим; сверка — набор мог смениться после переподписки.
      if (set.size === 0 && this.handlers.get(def.name) === set) {
        this.handlers.delete(def.name);
      }
    };
  }

  /** Снимок: подписка и отписка из обработчика не меняют текущую доставку. */
  private snapshot(name: string): Subscription[] {
    return [...(this.handlers.get(name) ?? [])];
  }

  /** Обработчик зовётся сразу; разрешается по его концу, сбой — в лог. */
  private run(handler: Handler, envelope: EventEnvelope): Promise<void> {
    try {
      return handler(envelope).catch((error: unknown) =>
        this.fail(envelope, error),
      );
    } catch (error) {
      this.fail(envelope, error);
      return Promise.resolve();
    }
  }

  private fail(envelope: EventEnvelope, error: unknown): void {
    const text = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack : undefined;
    this.logger.error(
      SOURCE,
      `обработчик события ${envelope.name} упал: ${text}`,
      {
        event: envelope.name,
        eventId: envelope.eventId,
        error: text,
        ...(stack === undefined ? {} : { stack }),
      },
    );
  }
}
