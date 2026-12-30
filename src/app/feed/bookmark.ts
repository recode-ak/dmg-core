import * as v from 'valibot';
import type { Clock, Logger } from '../context';
import { pause } from '../system/pause';
import { FEED_READER_SOURCE, type StageMarks } from './event-stages';
import type { FeedCursor, Publisher } from './feed.types';
import { Halted } from './halt';
import { FEED_SHIFT_MS } from './limits';
import { Outage } from './outage';

const Text = v.pipe(v.string(), v.nonEmpty());
const Count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));

const Saved = v.object({
  cursor: v.nullable(v.object({ seq: Count, eventId: Text })),
  event: v.optional(
    v.object({
      eventId: Text,
      stages: v.record(
        v.string(),
        v.object({ launches: Count, done: v.boolean() }),
      ),
    }),
  ),
});

type Saved = v.InferOutput<typeof Saved>;

/** Можно ли ждать файл: `catchUp` не ждёт, остановка прерывает ожидание. */
export type Waiting = {
  readonly stopped: AbortSignal;
  readonly retry: boolean;
};

/**
 * Закладка издателя и этапы текущего события. Память — главная, файл — её
 * копия: пустой опрос его не касается, а сдвиг мимо чужих событий доходит до
 * него не чаще раза в `FEED_SHIFT_MS`. Файл не читается или не пишется — стоим
 * и пробуем; ждать нельзя — `Halted`, следующий вызов дописывает.
 */
export class Bookmark {
  private saved: Saved | undefined;
  private loaded = false;
  /** Память новее файла. */
  private dirty = false;
  /** Сдвиг мимо чужих событий, ждущий своей очереди в файл. */
  private shifted = false;
  private writtenAt = Number.NEGATIVE_INFINITY;
  /** Этапы текущего события, начало которых посчитано этим запуском. */
  private readonly counted = new Set<string>();
  private readonly outage: Outage;

  constructor(
    private readonly spec: {
      publisher: string;
      file: Publisher['progress'];
      logger: Logger;
      clock: Clock;
      retryMs: number;
    },
  ) {
    this.outage = new Outage(spec.logger, spec.clock);
  }

  /** `undefined` — места ещё нет; `null` — журнал был пуст. */
  get cursor(): FeedCursor | null | undefined {
    return this.saved?.cursor;
  }

  /** Читает файл раз за запуск и дописывает то, что не записалось или пора. */
  async open(waiting: Waiting): Promise<void> {
    if (!this.loaded) {
      await this.persist(waiting, 'не читается', async () => {
        this.saved = await this.load();
        this.loaded = true;
      });
    }
    if (this.dirty || (this.shifted && this.due())) await this.flush(waiting);
  }

  /**
   * Место мимо чужих событий: в памяти сразу, в файл — не чаще раза в минуту.
   * Потерянный сдвиг стоит лишь повторного чтения чужого.
   */
  shift(cursor: FeedCursor | null, waiting: Waiting): Promise<void> {
    this.counted.clear();
    this.saved = { cursor };
    this.shifted = true;
    return this.due() ? this.flush(waiting) : Promise.resolve();
  }

  /** Конец чтения: дописывает отложенный сдвиг — одной попыткой. */
  async close(): Promise<void> {
    if (!this.shifted) return;
    const once = { stopped: new AbortController().signal, retry: false };
    try {
      await this.flush(once);
    } catch (error) {
      // Что не записалось — в логе; остановка этого не ждёт.
      if (!(error instanceof Halted)) throw error;
    }
  }

  /** Новое место; этапы прежнего события забываются. */
  moveTo(cursor: FeedCursor | null, waiting: Waiting): Promise<void> {
    const saved = this.saved;
    const same =
      saved !== undefined &&
      saved.event === undefined &&
      saved.cursor?.seq === cursor?.seq &&
      saved.cursor?.eventId === cursor?.eventId;
    if (same) return Promise.resolve();
    this.counted.clear();
    return this.write({ cursor }, waiting);
  }

  marks(eventId: string, waiting: Waiting): StageMarks {
    const stages = () =>
      this.saved?.event?.eventId === eventId ? this.saved.event.stages : {};
    const launches = (stage: string) => stages()[stage]?.launches ?? 0;
    const record = (stage: string, count: number, done: boolean) =>
      this.write(
        {
          cursor: this.saved?.cursor ?? null,
          event: {
            eventId,
            stages: { ...stages(), [stage]: { launches: count, done } },
          },
        },
        waiting,
      );
    return {
      done: (stage) => stages()[stage]?.done === true,
      unfinished: (stage) =>
        launches(stage) - (this.counted.has(stage) ? 1 : 0),
      start: (stage) => {
        // Посчитано, но могло не записаться: дописывает, не считая заново.
        if (this.counted.has(stage)) {
          return this.dirty ? this.flush(waiting) : Promise.resolve();
        }
        this.counted.add(stage);
        return record(stage, launches(stage) + 1, false);
      },
      cancel: (stage) => {
        this.counted.delete(stage);
        return record(stage, launches(stage) - 1, false);
      },
      pass: (stage) => record(stage, launches(stage), true),
    };
  }

  /** Негодный файл равен отсутствующему. */
  private async load(): Promise<Saved | undefined> {
    let content: unknown;
    try {
      content = await this.spec.file.read();
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return this.invalid();
    }
    if (content === undefined) return undefined;
    const parsed = v.safeParse(Saved, content);
    return parsed.success ? parsed.output : this.invalid();
  }

  private invalid(): undefined {
    const { publisher, logger } = this.spec;
    logger.error(
      FEED_READER_SOURCE,
      `Файл закладки издателя ${publisher} не разбирается: начинаем с конца журнала`,
      { publisher },
    );
  }

  /** Часы назад — не повод ждать дольше. */
  private due(): boolean {
    const since = this.spec.clock() - this.writtenAt;
    return since < 0 || since >= FEED_SHIFT_MS;
  }

  private write(next: Saved, waiting: Waiting): Promise<void> {
    this.saved = next;
    this.dirty = true;
    return this.flush(waiting);
  }

  private flush(waiting: Waiting): Promise<void> {
    return this.persist(waiting, 'не пишется', async () => {
      await this.spec.file.write(this.saved);
      this.dirty = false;
      this.shifted = false;
      this.writtenAt = this.spec.clock();
    });
  }

  private async persist(
    { stopped, retry }: Waiting,
    what: string,
    action: () => Promise<void>,
  ): Promise<void> {
    const { publisher, retryMs } = this.spec;
    for (;;) {
      try {
        await action();
        break;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.outage.failed(
          'warn',
          `Файл закладки издателя ${publisher} ${what}: ${reason}`,
          { publisher, reason },
        );
        if (!retry) throw new Halted();
        await pause(retryMs, stopped);
        if (stopped.aborted) throw new Halted();
      }
    }
    this.outage.over(`Файл закладки издателя ${publisher} снова доступен`, {
      publisher,
    });
  }
}
