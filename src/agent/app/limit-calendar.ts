import type { Timestamp } from '#core/kernel/time/timestamp';

const DAY = 86_400_000;

/**
 * Начала суток и месяца в часовом поясе. Сутки перевода часов короче или
 * длиннее 24 часов, а полуночи в них может не быть или быть две.
 * @see src/agent/app/limit-calendar.test.ts
 */
export class LimitCalendar {
  private readonly format: Intl.DateTimeFormat;

  constructor(timeZone: string) {
    this.format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
  }

  dayStart(at: Timestamp): Timestamp {
    const local = new Date(this.local(at));
    return this.midnight(
      Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()),
    );
  }

  /** Начало месяца, `shift` — на сколько месяцев вперёд. */
  monthStart(at: Timestamp, shift = 0): Timestamp {
    const local = new Date(this.local(at));
    return this.midnight(
      Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + shift, 1),
    );
  }

  /** Стенные часы пояса в момент `at` до секунды, записанные как время UTC. */
  private local(at: Timestamp): number {
    const read: Record<string, number> = {};
    for (const { type, value } of this.format.formatToParts(at)) {
      read[type] = Number(value);
    }
    const { year = 0, month = 1, day = 1, hour, minute, second } = read;
    return Date.UTC(year, month - 1, day, hour, minute, second);
  }

  /**
   * Момент, с которого в поясе идёт дата `wanted`. Смещение берётся за сутки
   * до и после: из двух кандидатов — меньший, где полночь уже наступила.
   */
  private midnight(wanted: number): Timestamp {
    const candidates = [wanted - DAY, wanted + DAY]
      .map((near) => wanted - (this.local(near) - near))
      .filter((candidate) => this.local(candidate) >= wanted);
    return Math.min(...candidates);
  }
}
