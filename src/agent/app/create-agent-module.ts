import { AgentModuleDef } from '#core/agent/agent.module';
import type { AnyAgentManifest } from '#core/agent/agent-manifest';
import type { ModuleDeps } from '#core/app/context';
import {
  ModuleFromDef,
  type ModuleMap,
} from '#core/app/module/module-from-def';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import type { Trace } from '#core/kernel/trace/trace';
import type { AgentModel } from './agent-model';
import type { AgentAsker } from './agent-system';
import { AskUc } from './ask.uc';
import { checkDeps } from './check-deps';
import { EndTalkUc } from './end-talk.uc';
import { GetAnswerUc } from './get-answer.uc';
import type { TalkRepo } from './talk.repo';
import type { ToolSet } from './tool-set';

export type AgentLimits = {
  /** Ходов разговора, которые помнит агент; по умолчанию 10. */
  readonly history?: number;
  /** Обращений к модели на один вопрос; по умолчанию 8. */
  readonly requests?: number;
  /** Сколько ждать ответа на вопрос, мс; по умолчанию 60 000. */
  readonly timeoutMs?: number;
};

export type AgentModuleDeps<U extends Identified = Identified> = ModuleDeps & {
  readonly model: AgentModel;
  /** Роль и манера агента — слова продукта. */
  readonly prompt: string;
  readonly manifest: AnyAgentManifest;
  readonly sets: readonly ToolSet<U>[];
  readonly asker: (
    caller: Caller<U>,
    trace: Trace,
  ) => AgentAsker | Promise<AgentAsker>;
  readonly limits?: AgentLimits;
  readonly talks: TalkRepo;
};

/**
 * Модуль `agent` с зависимостями — для сборки приложения. Негодная настройка —
 * исключение.
 * @see src/agent/app/check-deps.test.ts
 */
export function createAgentModule<U extends Identified>(
  deps: AgentModuleDeps<U>,
) {
  checkDeps(deps);
  const map = {
    useCases: {
      ask: AskUc<U>,
      getAnswer: GetAnswerUc<U>,
      endTalk: EndTalkUc<U>,
    },
    reactions: {},
    jobs: {},
  } satisfies ModuleMap<typeof AgentModuleDef, AgentModuleDeps<U>, U>;
  return new ModuleFromDef<typeof AgentModuleDef, AgentModuleDeps<U>, U>(
    AgentModuleDef,
    map,
    deps,
  );
}
