import * as v from 'valibot';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import type { Trace } from '#core/kernel/trace/trace';
import type { Turn } from '../talk/talk.ar';
import type { AgentCall, AgentMessage, AgentReply } from './agent-model';
import { agentSystem } from './agent-system';
import type { AgentModuleDeps } from './create-agent-module';
import { Deadline, Expired } from './deadline';
import { errorMeta, safeCode } from './log-meta';
import { ReplySchema } from './reply-schema';
import { BadToolList, Toolbox } from './toolbox';

export type Question<U extends Identified> = {
  readonly text: string;
  /** Ходы, которые помнит разговор. */
  readonly history: readonly Turn[];
  readonly askedBy: string;
  readonly caller: Caller<U>;
  readonly trace: Trace;
};

/** Обращений к модели на один вопрос, если продукт не задал. */
const REQUESTS = 8;

/** Сколько ждать ответа на вопрос, мс, если продукт не задал. */
const TIMEOUT_MS = 60_000;

export type Answer = { readonly text: string; readonly place?: string };

/** Где обмен не получился — для лога. */
type Step = 'asker' | 'tools' | 'model' | 'limit' | 'timeout';

/** Чего ждали, когда вышел срок, — для лога. */
type Awaited = 'asker' | 'tools' | 'model' | 'calls';

/**
 * Обмен с моделью по одному вопросу; `undefined` — неудача. Сбой модели,
 * набора и `asker` — неудача со строкой в лог, где нет текстов ошибки: там
 * бывают ключ и вопрос. Дольше срока не ждёт.
 * @see src/agent/app/failures.test.ts
 */
export async function exchange<U extends Identified>(
  deps: AgentModuleDeps<U>,
  question: Question<U>,
): Promise<Answer | undefined> {
  const deadline = new Deadline(deps.limits?.timeoutMs ?? TIMEOUT_MS);
  try {
    return await converse(deps, question, deadline);
  } finally {
    deadline.done();
  }
}

async function converse<U extends Identified>(
  deps: AgentModuleDeps<U>,
  { text, history, askedBy, caller, trace }: Question<U>,
  deadline: Deadline,
): Promise<Answer | undefined> {
  const failed = (step: Step, meta: Record<string, string> = {}) => {
    deps.app.logger.warn('ask', 'Агент не ответил', {
      step,
      correlationId: trace.correlationId,
      ...meta,
    });
    return undefined;
  };
  const timedOut = (at: Awaited) => failed('timeout', { at });
  const { signal } = deadline;

  let system: string;
  let timeZone: string;
  try {
    const asker = await deadline.wait(() => deps.asker(caller, trace));
    system = agentSystem(deps.prompt, deps.app.clock(), asker);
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
  const requests = deps.limits?.requests ?? REQUESTS;
  for (let request = 1; request <= requests; request++) {
    let reply: AgentReply;
    try {
      const given: unknown = await deadline.wait(() =>
        deps.model.reply(
          { system, askedBy, messages: [...messages], tools: toolbox.tools },
          signal,
        ),
      );
      if (!v.is(ReplySchema, given)) return failed('model');
      reply = given as AgentReply;
    } catch (error) {
      if (error instanceof Expired) return timedOut('model');
      return failed('model', errorMeta(error));
    }
    if (reply.kind === 'failed') {
      return failed('model', { reason: safeCode(reply.reason) });
    }
    if (reply.kind === 'text') {
      if (reply.text.trim() === '') return failed('model');
      const { place } = toolbox;
      return { text: reply.text, ...(place === undefined ? {} : { place }) };
    }
    if (reply.calls.length === 0) return failed('model');
    if (request < requests) {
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
