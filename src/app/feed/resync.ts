import type { Logger } from '../context';
import { FEED_READER_SOURCE, nameOf } from './event-stages';
import type { Publisher } from './feed.types';

/** Почему своё могло разойтись с издателем. */
export type ResyncReason = 'start' | 'returned' | 'lost' | 'skipped';

/**
 * Сверка одного издателя: один прогон по первому поводу, повторов нет.
 * События ждут его конца, но не дольше `waitMs` от начала.
 */
export class Resync {
  private gate: Promise<void> | undefined;

  constructor(
    private readonly spec: {
      publisher: string;
      run: Publisher['resync'];
      logger: Logger;
      waitMs: number;
    },
  ) {}

  need(_reason: ResyncReason): void {
    if (this.gate !== undefined) return;
    this.gate = new Promise((resolve) => {
      const timer = setTimeout(resolve, this.spec.waitMs);
      // Зависшая сверка не держит процесс.
      timer.unref();
      void this.execute().finally(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  settled(): Promise<void> {
    return this.gate ?? Promise.resolve();
  }

  private async execute(): Promise<void> {
    let failure: string;
    try {
      const result = await this.spec.run();
      if (!result.ok) failure = result.error.code;
      else if (result.value && result.value.failed > 0) {
        failure = `записей с отказом: ${result.value.failed}`;
      } else return;
    } catch (error) {
      failure = nameOf(error);
    }
    this.spec.logger.warn(
      FEED_READER_SOURCE,
      `Сверка с издателем ${this.spec.publisher} не прошла: ${failure}`,
      { publisher: this.spec.publisher, error: failure },
    );
  }
}
