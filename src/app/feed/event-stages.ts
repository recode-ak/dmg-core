import type { OperationRef } from '#core/kernel/caller/caller';
import type { Logger } from '../context';
import type { EventBus } from '../events/event-bus';
import type { EventEnvelope } from '../events/event-envelope';
import type { FeedApi } from './feed.types';
import { Halted } from './halt';

/** Источник записей читателя в логгере. */
export const FEED_READER_SOURCE = 'feed-reader';

/** Отметки этапов текущего события; этап — `<модуль>/<реакция>`. */
export type StageMarks = {
  done(stage: string): boolean;
  /** Отмечает этап пройденным; разрешается, когда отметка записана. */
  pass(stage: string): Promise<void>;
};

export type StageRun = {
  readonly publisher: string;
  readonly envelope: EventEnvelope;
  readonly marks: StageMarks;
  /** Этап пропущен — повод сверке. */
  skipped(): void;
  /** Остановка: следующий этап не начинается (`Halted`). */
  readonly stopped: AbortSignal;
};

/**
 * Этапы одного события: реакции по порядку сборки, затем подписчики шины.
 * Один на читателя: как исполнять этап, знает только он, а не цикл издателя.
 */
export class EventStages {
  constructor(
    private readonly spec: { api: FeedApi; bus: EventBus; logger: Logger },
  ) {}

  async run(event: StageRun): Promise<void> {
    const { envelope, marks, stopped } = event;
    for (const reaction of this.spec.api.reactionsTo(envelope.name)) {
      const stage = `${reaction.module}/${reaction.name}`;
      if (marks.done(stage)) continue;
      if (stopped.aborted) throw new Halted();
      await this.react(reaction, stage, event);
      await marks.pass(stage);
    }
    if (stopped.aborted) throw new Halted();
    await this.deliver(event);
  }

  private async react(
    reaction: OperationRef,
    stage: string,
    { publisher, envelope, skipped }: StageRun,
  ): Promise<void> {
    let error: string;
    try {
      const result = await this.spec.api.react(reaction, envelope);
      if (result.ok) return;
      error = result.error.code;
    } catch (thrown) {
      error = nameOf(thrown);
    }
    this.spec.logger.error(
      FEED_READER_SOURCE,
      `Реакция ${stage} на событие ${envelope.name} издателя ${publisher} пропущена: ${error}`,
      {
        publisher,
        reaction: stage,
        event: envelope.name,
        eventId: envelope.eventId,
        error,
      },
    );
    skipped();
  }

  /** Сбой подписчика пишет `EventSubscriber`; сюда бросают тестовые шины. */
  private async deliver({ publisher, envelope }: StageRun): Promise<void> {
    try {
      await this.spec.bus.deliver(envelope);
    } catch (thrown) {
      this.spec.logger.error(
        FEED_READER_SOURCE,
        `Подписчики события ${envelope.name} издателя ${publisher} отказали`,
        {
          publisher,
          event: envelope.name,
          eventId: envelope.eventId,
          error: nameOf(thrown),
        },
      );
    }
  }
}

/** Только имя: в тексте исключения могут быть значения полей. */
export function nameOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
