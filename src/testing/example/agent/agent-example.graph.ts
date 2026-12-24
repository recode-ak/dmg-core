import { AgentProvider } from '#core/agent/index';
import type { GraphApp } from '#core/graph/domain/graph-app.types';
import { AgentExampleAppDef } from './agent-example.app';
import { AgentExampleManifest } from './agent-example.manifest';

/** Вход `dmg-core graph` примера агента: приложение и поставщик агента. */
export const AgentExampleGraph: GraphApp = {
  def: AgentExampleAppDef,
  providers: [new AgentProvider(AgentExampleAppDef, AgentExampleManifest)],
};

export default AgentExampleGraph;
