// dmg-core/agent — модуль «Агент»: паспорт, Def операций, описание открытого
// агенту и поставщик графа. ArDef и state наружу не отдаются (D-45).

export { AgentModuleDef } from './agent.module';
export {
  AgentManifest,
  type AgentManifestSpec,
  type AgentOperation,
  type AnyAgentManifest,
} from './agent-manifest';
export { AgentProvider } from './graph/agent-provider';
export { ForgetTalksJobDef } from './talk/job/forget-talks.job';
export { AskUcDef } from './talk/uc/ask.uc';
export { EndTalkUcDef } from './talk/uc/end-talk.uc';
export { GetAnswerUcDef } from './talk/uc/get-answer.uc';
