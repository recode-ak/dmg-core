import type { Clock, Logger } from '../context';
import { FEED_READER_SOURCE } from './event-stages';

/**
 * Записи об одном перерыве: о пропаже и о возвращении. Сколько бы ни было
 * попыток — одна о пропаже; стала настройкой (`error`) после `warn` — ещё одна.
 */
export class Outage {
  private since: number | undefined;
  private level: 'warn' | 'error' = 'warn';

  constructor(
    private readonly logger: Logger,
    private readonly clock: Clock,
    private readonly source = FEED_READER_SOURCE,
  ) {}

  failed(
    level: 'warn' | 'error',
    message: string,
    meta: Record<string, unknown>,
  ): void {
    const worse = level === 'error' && this.level === 'warn';
    if (this.since !== undefined && !worse) return;
    this.since ??= this.clock();
    this.level = level;
    this.logger[level](this.source, message, meta);
  }

  /** Конец перерыва; `true` — он был. */
  over(message: string, meta: Record<string, unknown>): boolean {
    if (this.since === undefined) return false;
    const ms = this.clock() - this.since;
    this.since = undefined;
    this.level = 'warn';
    this.logger.info(this.source, message, { ...meta, ms });
    return true;
  }
}
