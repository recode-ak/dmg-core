import type {
  AgentModel,
  AgentReply,
  AgentRequest,
} from '#core/agent/app/index';

/**
 * Предел денег прогона: сумма сверяется до обращения, поэтому перебор — не
 * больше одного. Цена неизвестна — тоже стоп: считать дальше нечем.
 * @see scripts/agent-talks/run.test.ts
 */
export class Budget implements AgentModel {
  spent = 0;
  private unknown = false;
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

  async reply(request: AgentRequest, signal: AbortSignal): Promise<AgentReply> {
    if (this.stop !== undefined) {
      return { kind: 'failed', reason: 'budget', cost: 0 };
    }
    this.pending++;
    try {
      const reply = await this.model.reply(request, signal);
      if (reply.cost === undefined) this.unknown = true;
      else this.spent += reply.cost;
      return reply;
    } catch (error) {
      this.unknown = true;
      throw error;
    } finally {
      this.pending--;
    }
  }
}
