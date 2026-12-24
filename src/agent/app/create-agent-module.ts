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
import { ForgetTalksJob } from './forget-talks.job';
import { GetAnswerUc } from './get-answer.uc';
import type { QuestionRepo } from './question.repo';
import type { TalkRepo } from './talk.repo';
import type { ToolSet } from './tool-set';

export type AgentLimits = {
  /** Вопросов в месяц на всех, вместе с неудачами. */
  readonly perMonth: number;
  /** Пояс, в котором считаются сутки и месяц. */
  readonly timeZone: string;
  /** Отвеченных вопросов человека в сутки; по умолчанию 20. */
  readonly perDay?: number;
  /** Ходов разговора, которые помнит агент; по умолчанию 10. */
  readonly history?: number;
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
  readonly limits: AgentLimits;
  readonly talks: TalkRepo;
  readonly questions: QuestionRepo;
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
    jobs: { forgetTalks: ForgetTalksJob<U> },
  } satisfies ModuleMap<typeof AgentModuleDef, AgentModuleDeps<U>, U>;
  return new ModuleFromDef<typeof AgentModuleDef, AgentModuleDeps<U>, U>(
    AgentModuleDef,
    map,
    deps,
  );
}
