// dmg-core/agent/app — исполнение модуля «Агент»: сборка модуля, порты модели,
// наборов инструментов и хранилищ, агрегаты и готовые репозитории. Подделка
// модели для тестов — в dmg-core/testing.

export { QuestionAr, QuestionArDef } from '../question/question.ar';
export { QuestionState } from '../question/question.state';
export { TalkAr, TalkArDef, type Turn } from '../talk/talk.ar';
export { TalkState } from '../talk/talk.state';
export type {
  AgentCall,
  AgentMessage,
  AgentModel,
  AgentReply,
  AgentRequest,
  AgentTool,
} from './agent-model';
export type { AgentAsker } from './agent-system';
export {
  type AgentLimits,
  type AgentModuleDeps,
  createAgentModule,
} from './create-agent-module';
export { GraphTools, type GraphToolsDeps } from './graph-tools';
export { QuestionJsonRepo } from './infra/question.json-repo';
export { TalkMemoryRepo } from './infra/talk.memory-repo';
export { OperationTools, type OperationToolsDeps } from './operation-tools';
export type { QuestionRepo } from './question.repo';
export { StateTools, type StateToolsDeps } from './state-tools';
export type { TalkRepo } from './talk.repo';
export type { ToolCall, ToolResult, ToolSet } from './tool-set';
