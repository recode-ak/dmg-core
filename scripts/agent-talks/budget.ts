import type {
  AgentModel,
  AgentReply,
  AgentRequest,
} from '#core/agent/app/index';
import type { ClaudeUsage } from '#core/testing/example/agent/agent-example.claude-model';

type Rates = ClaudeUsage;

/** Вход вместе с кешем, длиннее которого у модели своя строка цен. */
const LONG_INPUT = 100_000;

/** Доллары за 1 млн токенов; сверено 2026-12-24. */
const PRICES = {
  'claude-haiku-5-5': {
    base: { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 },
    long: { input: 0.5, cacheWrite: 0.625, cacheRead: 0.05, output: 2.5 },
  },
  'claude-sonnet-5-6': {
    base: { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
  },
} satisfies Record<string, { base: Rates; long?: Rates }>;

export type PricedModel = keyof typeof PRICES;

/** Цена обращения в долларах. */
export function price(model: PricedModel, tokens: ClaudeUsage): number {
  const rows: { base: Rates; long?: Rates } = PRICES[model];
  const prompt = tokens.input + tokens.cacheWrite + tokens.cacheRead;
  const rates =
    rows.long !== undefined && prompt > LONG_INPUT ? rows.long : rows.base;
  return (
    (tokens.input * rates.input +
      tokens.cacheWrite * rates.cacheWrite +
      tokens.cacheRead * rates.cacheRead +
      tokens.output * rates.output) /
    1_000_000
  );
}

/** Отказ 4xx не оплачивается; списание при прочих поставщик не описывает. */
const FREE = /^http_4\d\d$/;

/**
 * Предел денег прогона: сумма сверяется до обращения, поэтому перебор — не
 * больше одного. Цена неизвестна — тоже стоп: считать дальше нечем.
 * @see scripts/agent-talks/run.test.ts
 */
export class Budget implements AgentModel {
  spent = 0;
  private unknown = false;
  /** Сколько раз названа цена. */
  private priced = 0;
  /** Обращения без ответа: срок агента вышел, а цены ещё нет. */
  private pending = 0;

  constructor(
    private readonly model: AgentModel,
    private readonly limit = 1,
  ) {}

  /** Почему обращаться больше нельзя; можно — `undefined`. */
  get stop(): string | undefined {
    if (this.unknown || this.pending > 0) return 'цена обращения неизвестна';
    return this.spent >= this.limit ? `истрачен ${this.limit} $` : undefined;
  }

  /** Цена обращения: подключение называет её из `onUsage` до ответа. */
  spend(dollars: number): void {
    this.priced++;
    this.spent += dollars;
  }

  async reply(request: AgentRequest, signal: AbortSignal): Promise<AgentReply> {
    if (this.stop !== undefined) {
      return { kind: 'failed', reason: 'budget' };
    }
    this.pending++;
    const before = this.priced;
    try {
      const reply = await this.model.reply(request, signal);
      const free = reply.kind === 'failed' && FREE.test(reply.reason);
      if (this.priced === before && !free) this.unknown = true;
      return reply;
    } catch (error) {
      this.unknown = true;
      throw error;
    } finally {
      this.pending--;
    }
  }
}
