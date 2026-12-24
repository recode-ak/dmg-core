import * as v from 'valibot';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import type { Trace } from '#core/kernel/trace/trace';
import type { Turn } from '../talk/talk.ar';
import type { AgentCall, AgentMessage, AgentReply } from './agent-model';
import { agentSystem } from './agent-system';
import type { AgentModuleDeps } from './create-agent-module';
import { Deadline, Expired } from './deadline';
import { ANSWER_MS } from './limits';
import { cleanLinks } from './link-cleaner';
import { errorMeta, safeCode } from './log-meta';
import { ReplySchema } from './reply-schema';
import { BadToolList, Toolbox } from './toolbox';

export type Question<U extends Identified> = {
  readonly text: string;
  /** Ходы, которые помнит разговор. */
  readonly history: readonly Turn[];
  /** Прежнего разговора нет, а начать заново человек не просил. */
  readonly forgotten: boolean;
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
type Step = 'asker' | 'tools' | 'model' | 'limit' | 'timeout';

/** Чего ждали, когда вышел срок, — для лога. */
type Awaited = 'asker' | 'tools' | 'model' | 'calls';

/**
 * Обмен с моделью по одному вопросу. Не бросает: сбой любой стороны — неудача
 * со строкой в лог, где нет текстов ошибки: там бывают ключ и вопрос. Дольше
 * `ANSWER_MS` не ждёт.
 * @see src/agent/app/failures.test.ts
 */
export async function exchange<U extends Identified>(
  deps: AgentModuleDeps<U>,
  question: Question<U>,
): Promise<Exchanged> {
  const deadline = new Deadline(ANSWER_MS);
  try {
    return await converse(deps, question, deadline);
  } finally {
    deadline.done();
  }
}

async function converse<U extends Identified>(
  deps: AgentModuleDeps<U>,
  { text, history, forgotten, caller, trace }: Question<U>,
  deadline: Deadline,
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
  const timedOut = (at: Awaited) => failed('timeout', { at });
  /** Ответ модели после срока: человеку он не нужен, но оплачен. */
  const late = (reply: unknown) => {
    if (!deadline.expired) return;
    const spent = sum(0, (reply as { cost?: unknown } | null)?.cost);
    deps.app.logger.warn('ask', 'Ответ модели пришёл после срока', {
      correlationId: trace.correlationId,
      ...(spent === undefined ? {} : { cost: spent }),
    });
  };
  const { signal } = deadline;

  let system: string;
  let timeZone: string;
  try {
    const asker = await deadline.wait(() => deps.asker(caller, trace));
    system = agentSystem(deps.prompt, deps.app.clock(), asker, forgotten);
    timeZone = asker.timeZone;
  } catch (error) {
    if (error instanceof Expired) return timedOut('asker');
    return failed('asker', errorMeta(error));
  }
  let toolbox: Toolbox<U>;
  try {
    toolbox = await deadline.wait(() =>
      Toolbox.open({
        sets: deps.sets,
        places: deps.manifest.places,
        logger: deps.app.logger,
        caller,
        trace,
        timeZone,
        signal,
      }),
    );
  } catch (error) {
    if (error instanceof Expired) return timedOut('tools');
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
      const given: unknown = await deadline.wait(() => {
        const pending = Promise.resolve(
          deps.model.reply(
            { system, messages: [...messages], tools: toolbox.tools },
            signal,
          ),
        );
        // Бросок после срока и сбой самой записи — молча.
        pending.then(late).catch(() => {});
        return pending;
      });
      // Цена своя и у ответа не по форме: обращение оплачено.
      cost = sum(cost, (given as { cost?: unknown } | null | undefined)?.cost);
      if (!v.is(ReplySchema, given)) return failed('model');
      reply = given as AgentReply;
    } catch (error) {
      // Обращение, возможно, оплачено — цена неизвестна.
      cost = undefined;
      if (error instanceof Expired) return timedOut('model');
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
      const { calls, carry } = reply;
      try {
        const results = await deadline.wait(() => toolbox.run(calls));
        messages.push(called(calls, carry), { role: 'tools', results });
      } catch (error) {
        if (error instanceof Expired) return timedOut('calls');
        throw error;
      }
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
