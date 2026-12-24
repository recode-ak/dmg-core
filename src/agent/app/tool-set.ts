import type { Caller, Identified } from '#core/kernel/caller/caller';
import type { Trace } from '#core/kernel/trace/trace';
import type { AgentTool } from './agent-model';

export type ToolCall<U extends Identified = Identified> = {
  readonly tool: string;
  readonly input: unknown;
  readonly caller: Caller<U>;
  /** Причина и цепочка вопроса, канал `agent`. */
  readonly trace: Trace;
  /** Пояс спросившего — из ответа `asker`. */
  readonly timeZone: string;
  readonly signal: AbortSignal;
};

export type ToolResult = { readonly text: string; readonly refused?: true };

/**
 * Набор инструментов агента. Набор только читает. Маски у своего набора нет:
 * вход уходит тому, к кому он ходит, — отвечает за это продукт. Ответ длиннее
 * 8000 знаков режется на части; `refused` — только `true` или нет поля.
 */
export type ToolSet<U extends Identified = Identified> = {
  readonly name: string;
  /** Открыт ли набор спросившему; зовётся раз на вопрос. */
  open(caller: Caller<U>): boolean | Promise<boolean>;
  tools(): readonly AgentTool[];
  call(call: ToolCall<U>): Promise<ToolResult>;
};
