import type { OperationRef } from '#core/kernel/caller/caller';
import type { DomainError } from '#core/kernel/errors/error';
import type { Result } from '#core/kernel/result/result';
import type { AppContext } from '../context';
import type { EventEnvelope } from '../events/event-envelope';
import { quietly } from '../feed/quietly';
import { LONG_RUN_WARN_MS } from '../job/scheduled-job-runner';
import { pause } from '../system/pause';
import { isTemporary } from './temporary';

/** Паузы перед повторами реакции на своё событие; за ними — «не доведена». */
const REACTION_RETRY_MS: readonly number[] = [1000, 5000, 30_000, 120_000];

/** Доставка одного события одной реакции. */
export type ReactionRun = {
  /** Одна попытка от загрузки до записи; не бросает. */
  attempt(): Promise<Result<void, DomainError>>;
  /** Попыток больше не будет, а реакция не исполнена; не бросает. */
  abandon(): Promise<void>;
};

/**
 * Доставка своих событий реакциям: события одного агрегата реакция получает по
 * очереди, временный отказ повторяется с паузами (при `mode: 'test'` — без
 * них), не вышло — `error` в лог: событие, реакция, причина.
 * @see docs/guides/event-reaction.md
 * @see src/app/reaction/reaction-delivery.test.ts
 */
export class ReactionDelivery {
  private readonly running = new Set<Promise<void>>();
  private readonly stopping = new AbortController();
  /**
   * Концы очередей: событий — по реакции и агрегату события, повторов — по
   * агрегату, на котором столкнулись.
   */
  private readonly turns = new Map<string, Promise<void>>();

  constructor(private readonly app: Pick<AppContext, 'logger' | 'mode'>) {}

  /** Доводит одну реакцию, дождавшись прежних событий того же агрегата. */
  run(
    reaction: OperationRef,
    event: EventEnvelope,
    delivery: ReactionRun,
  ): Promise<void> {
    const { module, name } = reaction;
    const run = this.inTurn(`${module}/${name}/${event.aggregateId}`, () =>
      this.watched(reaction, event, delivery),
    );
    this.running.add(run);
    const done = () => this.running.delete(run);
    run.then(done, done);
    return run;
  }

  /** Есть ли реакции в работе. */
  get idle(): boolean {
    return this.running.size === 0;
  }

  /**
   * Обрывает паузы — каждой ждущей остаётся одна попытка — и ждёт всех, в том
   * числе стоящих в очереди и начатых событиями других реакций.
   */
  async settle(): Promise<void> {
    this.stopping.abort();
    while (!this.idle) await Promise.allSettled(this.running);
  }

  /** Дольше срока задания (D-164) — одно предупреждение. */
  private async watched(
    reaction: OperationRef,
    event: EventEnvelope,
    delivery: ReactionRun,
  ): Promise<void> {
    const long = setTimeout(() => {
      // Из таймера бросок логгера уронил бы процесс.
      quietly(() =>
        this.app.logger.warn(
          reaction.name,
          `${subject(reaction, event)} идёт дольше ${LONG_RUN_WARN_MS / 60_000} мин: следующие события этого агрегата ждут`,
          meta(event),
        ),
      );
    }, LONG_RUN_WARN_MS);
    try {
      await this.persist(reaction, event, delivery);
    } finally {
      clearTimeout(long);
    }
  }

  private async persist(
    reaction: OperationRef,
    event: EventEnvelope,
    delivery: ReactionRun,
  ): Promise<void> {
    const { signal } = this.stopping;
    let contested: string | undefined;
    let last = false;
    for (let attempts = 1, pauses = 0; ; attempts++) {
      const res =
        contested === undefined
          ? await delivery.attempt()
          : await this.inTurn(contested, () => delivery.attempt());
      if (res.ok) {
        if (attempts > 1) this.done(reaction, event, attempts);
        return;
      }
      if (isTemporary(res.error)) {
        const first = contested === undefined;
        contested = contestedBy(res.error);
        if (first && contested !== undefined) continue;
        const delay = REACTION_RETRY_MS[pauses++];
        if (delay !== undefined && (!last || contested !== undefined)) {
          if (this.app.mode !== 'test') await pause(delay, signal);
          // Конфликт версии при остановке — не повод бросить: хранилище здорово.
          last = signal.aborted && contested === undefined;
          continue;
        }
      }
      // Отказ первой попытки без повторов уже в логе — вторая строка не нужна.
      try {
        if (attempts > 1) this.lost(reaction, event, res.error.code);
      } finally {
        await delivery.abandon();
      }
      return;
    }
  }

  private inTurn<T>(key: string, task: () => Promise<T>): Promise<T> {
    const run = (this.turns.get(key) ?? Promise.resolve()).then(task);
    const done = () => {
      if (this.turns.get(key) === tail) this.turns.delete(key);
    };
    const tail: Promise<void> = run.then(done, done);
    this.turns.set(key, tail);
    return run;
  }

  private done(
    reaction: OperationRef,
    event: EventEnvelope,
    attempts: number,
  ): void {
    this.app.logger.info(
      reaction.name,
      `${subject(reaction, event)} доведена с ${attempts}-й попытки`,
      meta(event),
    );
  }

  private lost(
    reaction: OperationRef,
    event: EventEnvelope,
    error: string,
  ): void {
    this.app.logger.error(
      reaction.name,
      `${subject(reaction, event)} не доведена: ${error}`,
      { ...meta(event), error },
    );
  }
}

function subject({ module, name }: OperationRef, event: EventEnvelope): string {
  return `Реакция ${module}/${name} на событие ${event.name}`;
}

function meta({ name, eventId }: EventEnvelope) {
  return { event: name, eventId };
}

/** Агрегат, запись которого опередили; отказ не о нём — `undefined`. */
function contestedBy(error: DomainError): string | undefined {
  if (error.code !== 'VERSION_CONFLICT') return undefined;
  return JSON.stringify(error.payload ?? null);
}
