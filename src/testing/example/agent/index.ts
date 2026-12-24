// Вход dmg-core/testing/example-agent: учебное приложение с агентом — состав,
// сборка, описание открытого агенту, вход графа, образцы подключения к модели и
// промпта. Пути глубже стабильными не считаются.

export { AgentExampleAppDef } from './agent-example.app';
export {
  AgentExampleApp,
  type AgentExamplePorts,
} from './agent-example.assembly';
export {
  ClaudeModel,
  type ClaudeModelSpec,
  type ClaudeUsage,
} from './agent-example.claude-model';
export { AgentExampleGraph } from './agent-example.graph';
export { AgentExampleHelpTools } from './agent-example.help-tools';
export { AgentExampleManifest } from './agent-example.manifest';
export {
  AGENT_EXAMPLE_PROMPT,
  AGENT_EXAMPLE_RULES,
} from './agent-example.prompt';
