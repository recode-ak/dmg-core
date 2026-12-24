import { AgentModuleDef } from '#core/agent/agent.module';
import { AgentManifest } from '#core/agent/agent-manifest';
import { ApiApp } from '#core/app/api-app/api-app';
import { UserCaller } from '#core/kernel/caller/caller';
import type { Trace } from '#core/kernel/trace/trace';
import {
  expectOk,
  type TempDir,
  testAppContext,
  testTrace,
  testUuid,
} from '#core/testing/index';

import type { AgentModel, AgentReply } from './agent-model';
import { type AgentModuleDeps, createAgentModule } from './create-agent-module';
import { QuestionJsonRepo } from './infra/question.json-repo';
import { TalkMemoryRepo } from './infra/talk.memory-repo';
import type { ToolCall, ToolSet } from './tool-set';

export type Person = { readonly uuid: string };

/** Момент часов теста: 24 декабря 2026 г., 18:05 в Алматы. */
export const NOW = Date.UTC(2026, 11, 24, 13, 5);

export const manifest = AgentManifest.define({
  operations: [],
  places: { tasks: 'Список задач' },
});

const silent: AgentModel = {
  reply: async () => ({ kind: 'failed', reason: 'silent' }),
};

/** Приложение из одного модуля агента: что не задано — поддельное. */
export function agentApp(
  dir: TempDir,
  over: Partial<Omit<AgentModuleDeps<Person>, 'app' | 'facades'>> = {},
) {
  const context = testAppContext({ at: NOW });
  const talks = over.talks ?? new TalkMemoryRepo();
  const questions =
    over.questions ?? new QuestionJsonRepo(dir.file('questions.json'));
  const api = new ApiApp<Person>(context.app, [
    {
      def: AgentModuleDef,
      create: (deps) =>
        createAgentModule<Person>({
          prompt: 'Ты помощник.',
          model: silent,
          manifest,
          sets: [],
          asker: () => ({ timeZone: 'Asia/Almaty' }),
          limits: { perMonth: 100, timeZone: 'Asia/Almaty' },
          ...over,
          ...deps,
          talks,
          questions,
        }),
    },
  ]);
  return { ...context, api, talks, questions };
}

export const MARINA: Person = { uuid: testUuid(1) };
export const OLEG: Person = { uuid: testUuid(2) };

export type AgentApp = ReturnType<typeof agentApp>;

/** Операции модуля от лица человека; отказ операции — провал теста. */
export function operations(app: AgentApp, person: Person = MARINA) {
  const caller = new UserCaller(person);
  const send = (uc: string, input: object, trace: Trace) =>
    app.api.dispatchByName('agent', { uc, input }, caller, trace);
  return {
    async ask(text: string, fresh = false, trace = testTrace()) {
      return expectOk(await send('ask', { text, fresh }, trace));
    },
    askRaw: (text: string, fresh = false) =>
      send('ask', { text, fresh }, testTrace()),
    async answer() {
      return expectOk(await send('getAnswer', {}, testTrace()));
    },
    async end() {
      return expectOk(await send('endTalk', {}, testTrace()));
    },
  };
}

/** Записанные в файл вопросы. */
export async function questionsIn(dir: TempDir): Promise<unknown[]> {
  return (await Bun.file(dir.file('questions.json')).json()) as unknown[];
}

export const text = (value: string, cost = 1): AgentReply => ({
  kind: 'text',
  text: value,
  cost,
});

/** Ответ с вызовами: имена инструментов, `id` — по порядку. */
export const calls = (...tools: string[]): AgentReply => ({
  kind: 'calls',
  calls: tools.map((tool, i) => ({ id: `c${i + 1}`, tool, input: { n: i } })),
  cost: 1,
});

/** Набор из названных инструментов; что отвечать — `over.call`. */
export function toolSet(
  name: string,
  tools: readonly string[],
  over: Partial<ToolSet<Person>> = {},
) {
  const seen: ToolCall<Person>[] = [];
  const answer = over.call ?? (async ({ tool }) => ({ text: `итог ${tool}` }));
  const set: ToolSet<Person> = {
    name,
    open: () => true,
    tools: () =>
      tools.map((tool) => ({
        name: tool,
        description: `Инструмент ${tool}`,
        input: { type: 'object', properties: {} },
      })),
    ...over,
    call: (call) => {
      seen.push(call);
      return answer(call);
    },
  };
  return { set, seen };
}
