import type { OperationRef } from '#core/kernel/caller/caller';
import type { Logger } from '../context';
import type { EventBus } from '../events/event-bus';
import type { EventEnvelope } from '../events/event-envelope';
import type { FeedApi } from './feed.types';
import { pause } from './halt';
import { FEED_RETRY_MS, FEED_STAGE_LAUNCHES, FEED_STAGE_MS } from './limits';
import { StageLock } from './stage-lock';

/** Источник записей читателя в логгере. */
export const FEED_READER_SOURCE = 'feed-reader';

/**
 * Отметки этапов текущего события; этап — `<модуль>/<реакция>` или
 * `subscribers`. Записи разрешаются, когда отметка в файле.
 */
export type StageMarks = {
  done(stage: string): boolean;
  /** Сколько прежних запусков процесса начали этап и не дошли. */
  unfinished(stage: string): number;
  /** «Начата»: счёт растёт раз за запуск процесса, а не на попытку. */
  start(stage: string): Promise<void>;
  /** Возвращает счёт: попытка кончилась, перед повтором — новый `start`. */
  cancel(stage: string): Promise<void>;
  pass(stage: string): Promise<void>;
};

export type StageRun = {
  readonly publisher: string;
  readonly envelope: EventEnvelope;
  readonly marks: StageMarks;
  /** Этап пропущен — повод сверке. */
  skipped(): void;
  /** Паузы между попытками; у `catchUp` их нет. */
  readonly pauses: boolean;
  /** Остановка: следующий этап и повтор не начинаются (`Halted`). */
  readonly stopped: AbortSignal;
  /**
   * Повторы временного отказа `error` кончились: почему пропустить этап;
   * `undefined` — отказ мог быть из-за издателя, повторы идут с начала.
   * Издатель пропал — исключение: событие ждёт его. Нет — спросить некого.
   */
  giveUp?(error: string): Promise<string | undefined>;
};

export type StageTimes = {
  /** Срок одного вызова. */
  readonly stageMs: number;
  /** Паузы перед повторами: сколько пауз, столько и повторов. */
  readonly retryMs: readonly number[];
};

const TIMES: StageTimes = { stageMs: FEED_STAGE_MS, retryMs: FEED_RETRY_MS };

const SUBSCRIBERS = 'subscribers';

type Failure = {
  /** Код отказа, имя исключения или причина словами — без значений полей. */
  readonly error: string;
  readonly temporary: boolean;
  /** Этап всё же пройден: сбой подписчика — не пропуск. */
  readonly done?: true;
};

type Stage = {
  readonly name: string;
  /** Не бросает: сбой — `Failure`. */
  call(): Promise<Failure | undefined>;
};

/**
 * Этапы одного события: реакции по порядку сборки, затем подписчики шины.
 * Один на читателя: замок этапов и зависшие вызовы — общие для издателей.
 */
export class EventStages {
  private readonly lock = new StageLock();
  /** Вызовы, не вернувшиеся в срок, — по имени этапа. */
  private readonly hung = new Map<string, number>();
  private readonly times: StageTimes;

  constructor(
    private readonly spec: {
      api: FeedApi;
      bus: EventBus;
      logger: Logger;
      times?: StageTimes;
    },
  ) {
    this.times = spec.times ?? TIMES;
  }

  async run(event: StageRun): Promise<void> {
    for (const reaction of this.spec.api.reactionsTo(event.envelope.name)) {
      await this.stage(this.reaction(reaction, event.envelope), event);
    }
    await this.stage(this.subscribers(event.envelope), event);
  }

  private reaction(reaction: OperationRef, envelope: EventEnvelope): Stage {
    return {
      name: `${reaction.module}/${reaction.name}`,
      call: async () => {
        try {
          const result = await this.spec.api.react(reaction, envelope);
          if (result.ok) return undefined;
          const { code, kind } = result.error;
          const temporary = kind === 'internal' || code === 'VERSION_CONFLICT';
          return { error: code, temporary };
        } catch (thrown) {
          return { error: nameOf(thrown), temporary: false };
        }
      },
    };
  }

  /** Сбой подписчика пишет `EventSubscriber`; сюда бросают тестовые шины. */
  private subscribers(envelope: EventEnvelope): Stage {
    return {
      name: SUBSCRIBERS,
      call: async () => {
        try {
          await this.spec.bus.deliver(envelope);
          return undefined;
        } catch (thrown) {
          return { error: nameOf(thrown), temporary: false, done: true };
        }
      },
    };
  }

  /**
   * Замок — на время вызова вместе с отметками: сосед, ждущий очереди, ничего
   * не записал и чужое падение в свой счёт не получит.
   */
  private async stage(stage: Stage, event: StageRun): Promise<void> {
    const { name } = stage;
    const { marks, stopped } = event;
    if (marks.done(name)) return;
    const crashed = marks.unfinished(name);
    if (crashed >= FEED_STAGE_LAUNCHES) {
      return this.skip(name, 'процесс трижды не пережил этот этап', event);
    }
    for (let attempt = 0; ; attempt++) {
      const release = await this.lock.acquire(crashed > 0, stopped);
      const delay = this.times.retryMs[attempt];
      let error: string;
      try {
        if (this.hung.has(name)) {
          if (name === SUBSCRIBERS) {
            // Прежняя рассылка ещё идёт: эту зовём, но не ждём.
            void stage.call();
            return await marks.pass(name);
          }
          return await this.skip(name, 'прежний вызов ещё не вернулся', event);
        }
        await marks.start(name);
        const failure = await this.within(stage);
        if (failure === undefined) return await marks.pass(name);
        if (failure.done) {
          this.refused(failure.error, event);
          return await marks.pass(name);
        }
        const last = delay === undefined && event.giveUp === undefined;
        if (!failure.temporary || last) {
          return await this.skip(name, failure.error, event);
        }
        error = failure.error;
        // В паузе этап не идёт: ни остановка, ни падение соседа — не его.
        await marks.cancel(name);
      } finally {
        release();
      }
      // Издателя, как и паузу, ждём без замка: соседи идут.
      if (delay === undefined) {
        const why = await event.giveUp?.(error);
        if (why !== undefined) return this.skip(name, why, event);
        attempt = -1;
      } else if (event.pauses) await pause(delay, stopped);
    }
  }

  /** Вызов не дольше срока; опоздавший исход никто не видит. */
  private async within({ name, call }: Stage): Promise<Failure | undefined> {
    const running = call();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(resolve, this.times.stageMs, 'late');
    });
    const first = await Promise.race([running, late]);
    clearTimeout(timer);
    if (first !== 'late') return first;
    this.hung.set(name, (this.hung.get(name) ?? 0) + 1);
    void running.then(() => {
      const left = (this.hung.get(name) ?? 1) - 1;
      if (left === 0) this.hung.delete(name);
      else this.hung.set(name, left);
    });
    return { error: 'не ответил вовремя', temporary: false };
  }

  private skip(
    stage: string,
    error: string,
    { publisher, envelope, marks, skipped }: StageRun,
  ): Promise<void> {
    const { name, eventId } = envelope;
    const what =
      stage === SUBSCRIBERS
        ? `Подписчики события ${name} издателя ${publisher} пропущены`
        : `Реакция ${stage} на событие ${name} издателя ${publisher} пропущена`;
    this.spec.logger.error(FEED_READER_SOURCE, `${what}: ${error}`, {
      publisher,
      reaction: stage,
      event: name,
      eventId,
      error,
    });
    skipped();
    return marks.pass(stage);
  }

  private refused(error: string, { publisher, envelope }: StageRun): void {
    this.spec.logger.error(
      FEED_READER_SOURCE,
      `Подписчики события ${envelope.name} издателя ${publisher} отказали`,
      {
        publisher,
        event: envelope.name,
        eventId: envelope.eventId,
        error,
      },
    );
  }
}

/** Только имя: в тексте исключения могут быть значения полей. */
export function nameOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
