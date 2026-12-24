import type {
  AgentModel,
  AgentReply,
  AgentRequest,
} from '../agent/app/agent-model';

/** Ответ по сценарию: готовый или от запроса и `signal`. */
export type ScriptedReply =
  | AgentReply
  | ((
      request: AgentRequest,
      signal: AbortSignal,
    ) => AgentReply | Promise<AgentReply>);

/** Модель для тестов: отвечает по очереди тем, что ей дали. */
export class ScriptedAgentModel implements AgentModel {
  /** Запросы — копии на момент вызова. */
  readonly requests: AgentRequest[] = [];
  private readonly queue: ScriptedReply[];

  constructor(...replies: ScriptedReply[]) {
    this.queue = replies;
  }

  push(...replies: ScriptedReply[]): void {
    this.queue.push(...replies);
  }

  async reply(request: AgentRequest, signal: AbortSignal): Promise<AgentReply> {
    this.requests.push(structuredClone(request));
    const next = this.queue.shift();
    if (next === undefined) {
      throw new Error(
        `ScriptedAgentModel: ответы кончились, обращение ${this.requests.length}`,
      );
    }
    return typeof next === 'function' ? next(request, signal) : next;
  }
}
