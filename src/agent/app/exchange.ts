import * as v from 'valibot';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import type { Trace } from '#core/kernel/trace/trace';
import type { Turn } from '../talk/talk.ar';
import type { AgentCall, AgentMessage, AgentReply } from './agent-model';
import { agentSystem } from './agent-system';
import type { AgentModuleDeps } from './create-agent-module';
import { cleanLinks } from './link-cleaner';
import { errorMeta, safeCode } from './log-meta';
import { ReplySchema } from './reply-schema';
import { BadToolList, Toolbox } from './toolbox';

export type Question<U extends Identified> = {
  readonly text: string;
  /** Ходы, которые помнит разговор. */
  readonly history: readonly Turn[];
  readonly caller: Caller<U>;
  readonly trace: Trace;
};

/** Обращений к модели на один вопрос. */
const REQUEST_LIMIT = 8;

/** Чем кончился обмен; без `answer` — неудача, без `cost` — цена неизвестна. */
export type Exchanged = {
  readonly answer?: { readonly text: string; readonly place?: string };
  readonly cost?: number;
};

/** Где обмен не получился — для лога. */
type Step = 'asker' | 'tools' | 'model' | 'limit';

/**
 * Обмен с моделью по одному вопросу. Не бросает: сбой любой стороны — неудача
 * со строкой в лог, где нет текстов ошибки: там бывают ключ и вопрос.
 * @see src/agent/app/failures.test.ts
 */
export async function exchange<U extends Identified>(
  deps: AgentModuleDeps<U>,
  { text, history, caller, trace }: Question<U>,
): Promise<Exchanged> {
  /** Сумма цен обращений; `undefined` — хоть одна неизвестна. */
  let cost: number | undefined = 0;
  const failed = (step: Step, meta: Record<string, string> = {}) => {
    deps.app.logger.warn('ask', 'Агент не ответил', {
      step,
      correlationId: trace.correlationId,
      ...meta,
    });
    return priced({}, cost);
  };
  const signal = new AbortController().signal;

  let system: string;
  try {
    system = agentSystem(
      deps.prompt,
      deps.app.clock(),
      await deps.asker(caller, trace),
    );
  } catch (error) {
    return failed('asker', errorMeta(error));
  }
  let toolbox: Toolbox<U>;
  try {
    toolbox = await Toolbox.open({
      sets: deps.sets,
      places: deps.manifest.places,
      logger: deps.app.logger,
      caller,
      trace,
      signal,
    });
  } catch (error) {
    if (!(error instanceof BadToolList)) {
      return failed('tools', errorMeta(error));
    }
    // Имя инструмента не пишется: оно может прийти снаружи.
    const { set, kind } = error.refusal;
    return failed('tools', { set, refusal: kind });
  }

  const messages: AgentMessage[] = history.flatMap((turn) => [
    { role: 'user', text: turn.question },
    { role: 'agent', text: turn.answer },
  ]);
  messages.push({ role: 'user', text });
  for (let request = 1; request <= REQUEST_LIMIT; request++) {
    let reply: AgentReply;
    try {
      const given: unknown = await deps.model.reply(
        { system, messages: [...messages], tools: toolbox.tools },
        signal,
      );
      // Цена своя и у ответа не по форме: обращение оплачено.
      cost = sum(cost, (given as { cost?: unknown } | null | undefined)?.cost);
      if (!v.is(ReplySchema, given)) return failed('model');
      reply = given as AgentReply;
    } catch (error) {
      cost = undefined;
      return failed('model', errorMeta(error));
    }
    if (reply.kind === 'failed') {
      return failed('model', { reason: safeCode(reply.reason) });
    }
    if (reply.kind === 'text') {
      // Чистка — до записи: очищенное видят и человек, и модель в истории.
      const text = cleanLinks(reply.text);
      if (text.trim() === '') return failed('model');
      const { place } = toolbox;
      const answer = {
        text,
        ...(place === undefined ? {} : { place }),
      };
      return priced({ answer }, cost);
    }
    if (reply.calls.length === 0) return failed('model');
    if (request < REQUEST_LIMIT) {
      messages.push(called(reply.calls, reply.carry), {
        role: 'tools',
        results: await toolbox.run(reply.calls),
      });
    }
  }
  return failed('limit');
}

function called(calls: readonly AgentCall[], carry: unknown): AgentMessage {
  return {
    role: 'agent',
    calls,
    ...(carry === undefined ? {} : { carry }),
  };
}

/** Неизвестная, не конечная и отрицательная цена делают сумму неизвестной. */
function sum(total: number | undefined, cost: unknown) {
  if (total === undefined || typeof cost !== 'number' || !(cost >= 0)) {
    return undefined;
  }
  return Number.isFinite(total + cost) ? total + cost : undefined;
}

function priced(
  result: Omit<Exchanged, 'cost'>,
  cost: number | undefined,
): Exchanged {
  return cost === undefined ? result : { ...result, cost };
}
