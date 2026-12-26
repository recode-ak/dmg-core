import type { Clock, Logger } from '../context';
import type { Waiting } from './bookmark';
import { nameOf } from './event-stages';
import type { Publisher } from './feed.types';
import { Outage } from './outage';
import type { FeedTimes } from './publisher-loop';

/** Почему своё могло разойтись с издателем. */
export type ResyncReason = 'start' | 'returned' | 'lost' | 'skipped';

type ResyncTimes = Pick<FeedTimes, 'resyncWaitMs' | 'resyncMs' | 'resyncMaxMs'>;

/**
 * Сверка одного издателя. Каждый повод закрыт прогоном, начатым после него;
 * нечистый прогон повторяется всё реже. Прогоны идут только внутри вызова
 * цикла (`enter` … `leave`), по одному.
 */
export class Resync {
  private call: Waiting | undefined;
  /** Есть повод, прогон по которому не начат. */
  private asked = false;
  /** Прошлый исход нечистый. */
  private dirty = false;
  /** Идущий прогон: разрешается его концом или сроком ожидания. */
  private gate: Promise<void> | undefined;
  private pause: ReturnType<typeof setTimeout> | undefined;
  /** Конец последнего прогона — от него считается пауза. */
  private endedAt = 0;
  /** Пауза после следующего нечистого исхода. */
  private backoff: number;
  private readonly failing: Outage;
  /** Отдельно от отказов: долгий прогон не должен спрятать их причину. */
  private readonly slow: Outage;

  constructor(
    private readonly spec: {
      publisher: string;
      run: Publisher['resync'];
      logger: Logger;
      clock: Clock;
      times: ResyncTimes;
    },
  ) {
    this.failing = new Outage(spec.logger, spec.clock);
    this.slow = new Outage(spec.logger, spec.clock);
    this.backoff = spec.times.resyncMs;
  }

  /** Начало `run` или `drain`; недобранное прошлым вызовом идёт сразу. */
  enter(call: Waiting): void {
    this.call = call;
    // Идущий прогон сам ответит за прошлый нечистый.
    this.asked ||= this.dirty && this.gate === undefined;
    this.start();
  }

  /** Конец вызова: повтор снят, идущий прогон доживает сам. */
  leave(): void {
    this.call = undefined;
    clearTimeout(this.pause);
    this.pause = undefined;
  }

  need(reasons: readonly ResyncReason[]): void {
    if (reasons.length === 0) return;
    this.asked = true;
    if (reasons.includes('returned')) this.hurry();
    this.start();
  }

  /**
   * Идущий прогон кончился с любым исходом или ждём его дольше срока;
   * назначенный повтор не ждут.
   */
  async settled(): Promise<void> {
    for (let gate = this.gate; gate !== undefined; gate = this.gate) {
      await gate;
      if (gate === this.gate) return;
    }
  }

  private start(): void {
    const { call } = this;
    if (!this.asked || this.gate || this.pause) return;
    if (call === undefined || call.stopped.aborted) return;
    this.asked = false;
    const { promise, resolve } = Promise.withResolvers<void>();
    this.gate = promise;
    const { publisher } = this.spec;
    const timer = setTimeout(() => {
      this.slow.failed(
        'warn',
        `Сверка с издателем ${publisher} идёт долго: события её не ждут`,
        { publisher },
      );
      resolve();
    }, this.spec.times.resyncWaitMs);
    // Зависшая сверка не держит процесс. `leave` срок не снимает: его ждёт
    // `settled` следующего вызова.
    timer.unref();
    void this.execute(call).finally(() => {
      clearTimeout(timer);
      resolve();
    });
  }

  private async execute(call: Waiting): Promise<void> {
    const failure = await this.attempt();
    this.gate = undefined;
    this.report(failure);
    this.dirty = failure !== undefined;
    // `catchUp` свою нечистую не повторяет: она достаётся следующему вызову.
    if (this.dirty && (call.retry || call !== this.call)) this.asked = true;
    this.endedAt = this.spec.clock();
    if (this.call?.retry && !this.call.stopped.aborted) {
      this.rest(this.nextPause(this.dirty));
    }
    this.start();
  }

  /** `undefined` — чисто; иначе чем не прошла, без значений полей. */
  private async attempt(): Promise<string | undefined> {
    try {
      const result = await this.spec.run();
      if (!result.ok) return result.error.code;
      const failed = result.value?.failed ?? 0;
      return failed > 0 ? `записей с отказом: ${failed}` : undefined;
    } catch (error) {
      return nameOf(error);
    }
  }

  private report(error: string | undefined): void {
    const { publisher } = this.spec;
    this.slow.over(`Долгая сверка с издателем ${publisher} кончилась`, {
      publisher,
    });
    if (error === undefined) {
      this.failing.over(`Сверка с издателем ${publisher} прошла`, {
        publisher,
      });
      return;
    }
    this.failing.failed(
      'warn',
      `Сверка с издателем ${publisher} не прошла: ${error}`,
      { publisher, error },
    );
  }

  /** После чистой — минута; нечистые подряд — вдвое реже, до предела. */
  private nextPause(dirty: boolean): number {
    const { resyncMs, resyncMaxMs } = this.spec.times;
    const pause = dirty ? this.backoff : resyncMs;
    this.backoff = dirty ? Math.min(pause * 2, resyncMaxMs) : resyncMs;
    return pause;
  }

  private rest(ms: number): void {
    clearTimeout(this.pause);
    this.pause = setTimeout(() => {
      this.pause = undefined;
      this.start();
    }, ms);
    // Повтор не держит процесс.
    this.pause.unref();
  }

  /** Издатель вернулся: счёт с начала, ждать не дольше минуты от прогона. */
  private hurry(): void {
    const { clock, times } = this.spec;
    this.backoff = times.resyncMs;
    if (this.pause === undefined) return;
    // Часы перевели назад — минута идёт с этого места, а не с каждого повода.
    this.endedAt = Math.min(this.endedAt, clock());
    const left = this.endedAt + times.resyncMs - clock();
    if (left > 0) {
      this.rest(left);
    } else {
      clearTimeout(this.pause);
      this.pause = undefined;
    }
  }
}
