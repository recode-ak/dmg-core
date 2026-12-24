import type { Timestamp } from '#core/kernel/time/timestamp';
import type { AgentLimits } from './create-agent-module';
import { LimitCalendar } from './limit-calendar';

export { TALK_TTL_MS } from '../talk/talk.ar';

/** Отвеченных вопросов человека в сутки, если продукт не задал. */
export const PER_DAY = 20;

/** Неудач человека подряд, после которых наступает перерыв. */
export const FAILURES_IN_ROW = 3;

/** Перерыв: от начала последней неудачи. */
export const PAUSE_MS = 3_600_000;

/** Сколько ждать ответа на вопрос — весь обмен целиком. */
export const ANSWER_MS = 60_000;

const DAY = 86_400_000;

/** Что знает о вопросе счёт пределов; без `outcome` — на него ещё отвечают. */
export type Asked = {
  readonly uuid: string;
  readonly askedBy: string;
  readonly createdAt: Timestamp;
  readonly outcome?: 'answered' | 'failed' | undefined;
};

export type Refusal =
  | { readonly outcome: 'monthLimit'; readonly until: Timestamp }
  | { readonly outcome: 'dayLimit' }
  | {
      readonly outcome: 'paused';
      readonly until: Timestamp;
      readonly again: true;
    };

/**
 * Пределы вопросов. Считается записанное вместе с вопросами этого процесса:
 * файл пишется позже, и одновременные вопросы прошли бы мимо предела. Между
 * `refusal` и `note` того же вопроса не должно быть `await`.
 * @see src/agent/app/limits.test.ts
 */
export class Limits {
  private readonly calendar: LimitCalendar;
  private readonly own = new Map<string, Asked>();

  constructor(private readonly limits: AgentLimits) {
    this.calendar = new LimitCalendar(limits.timeZone);
  }

  /** С какого момента нужны записанные вопросы. */
  since(at: Timestamp): Timestamp {
    return Math.min(this.calendar.monthStart(at), at - DAY);
  }

  note(asked: Asked): void {
    this.own.set(asked.uuid, asked);
  }

  refusal(
    stored: readonly Asked[],
    askedBy: string,
    at: Timestamp,
  ): Refusal | undefined {
    const known = this.known(stored, at);
    // Порядок: «завтра» при конченом месяце было бы неправдой.
    const month = this.calendar.monthStart(at);
    const asked = known.filter((q) => q.createdAt >= month);
    if (asked.length >= this.limits.perMonth) {
      const until = this.calendar.monthStart(at, 1);
      return { outcome: 'monthLimit', until };
    }
    const day = this.calendar.dayStart(at);
    const today = known.filter(
      (q) =>
        q.askedBy === askedBy && q.createdAt >= day && q.outcome !== 'failed',
    );
    if (today.length >= (this.limits.perDay ?? PER_DAY)) {
      return { outcome: 'dayLimit' };
    }
    const until = this.pauseAfter(known, askedBy, at);
    if (until !== undefined && until > at) {
      return { outcome: 'paused', until, again: true };
    }
    return undefined;
  }

  /**
   * До какого перерыв, если вопрос, заданный в `at`, кончился неудачей в
   * `now`: заданные следом и уже отвеченные — не из будущего.
   */
  pause(
    stored: readonly Asked[],
    askedBy: string,
    at: Timestamp,
    now: Timestamp,
  ): Timestamp | undefined {
    const known = this.known(stored, Math.max(at, now));
    return this.pauseAfter(known, askedBy, at);
  }

  /** Три последних за сутки — все неудачи: час после начала последнего. */
  private pauseAfter(
    known: readonly Asked[],
    askedBy: string,
    at: Timestamp,
  ): Timestamp | undefined {
    const last = known
      .filter(
        (q) =>
          q.askedBy === askedBy &&
          q.outcome !== undefined &&
          at - q.createdAt <= DAY,
      )
      // При равном времени ответ считается раньше неудач — от порядка
      // выборки перерыв не зависит.
      .sort(
        (a, b) =>
          b.createdAt - a.createdAt ||
          String(b.outcome).localeCompare(String(a.outcome)),
      )
      .slice(0, FAILURES_IN_ROW);
    const [latest] = last;
    const failed =
      last.length === FAILURES_IN_ROW &&
      last.every((q) => q.outcome === 'failed');
    return failed && latest ? latest.createdAt + PAUSE_MS : undefined;
  }

  /**
   * Записанные и свои, без повторов; свои старше `since` выбрасываются.
   * Заданное позже `at` — след ушедших вперёд часов — не считается, кроме
   * вопросов, на которые ещё отвечают: иначе часы открыли бы обход предела.
   */
  private known(stored: readonly Asked[], at: Timestamp): Asked[] {
    const since = this.since(at);
    const all = new Map(stored.map((q) => [q.uuid, q]));
    for (const [uuid, asked] of this.own) {
      if (asked.createdAt < since) this.own.delete(uuid);
      else all.set(uuid, asked);
    }
    return [...all.values()].filter(
      (q) => q.createdAt <= at || q.outcome === undefined,
    );
  }
}
