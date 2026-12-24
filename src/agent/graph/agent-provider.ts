import manifestFile from '../../../package.json' with { type: 'json' };
import type { AnyAppDef } from '../../domain/contracts/app-def';
import { DefIndex } from '../../graph/def-index';
import { DomainIds } from '../../graph/domain/domain-ids';
import type {
  GraphContribution,
  GraphProvider,
} from '../../graph/graph-provider';
import type { GraphRule } from '../../graph/graph-rule.types';
import type { GraphKinds } from '../../graph/kind-registry.types';
import { AgentModuleDef } from '../agent.module';
import type { AnyAgentManifest } from '../agent-manifest';
import { AskUcDef } from '../talk/uc/ask.uc';
import { AGENT_KINDS, AGENT_PROVIDER, AGENT_READS } from './agent-kinds';
import { AgentAppRule, type AgentGaps } from './agent-rule';

/**
 * Поставщик агента: рёбра `agentReads` от `ask` к открытым операциям — по ним
 * `who-calls` и `impact` видят агента. Без модуля `agent` в приложении рёбер
 * нет (начала у них не было бы), об этом говорит `AGT-02`.
 * @see src/agent/agent-provider.test.ts
 */
export class AgentProvider implements GraphProvider {
  readonly name = AGENT_PROVIDER;
  readonly version: string = manifestFile.version;

  constructor(
    private readonly app: AnyAppDef,
    private readonly manifest: AnyAgentManifest,
  ) {}

  kinds(): GraphKinds {
    return AGENT_KINDS;
  }

  contribute(): GraphContribution {
    const index = DefIndex.from(this.app.modules);
    if (!index.modules.includes(AgentModuleDef)) {
      return { nodes: [], edges: [] };
    }
    const ids = new DomainIds(this.app);
    const from = ids.operation(AskUcDef);
    return {
      nodes: [],
      edges: this.manifest.operations
        .filter((operation) => index.moduleOf(operation) !== undefined)
        .map((operation) => ({
          kind: AGENT_READS,
          from,
          to: ids.operation(operation),
        })),
    };
  }

  private static moduleState(index: DefIndex): AgentGaps['module'] {
    if (index.modules.includes(AgentModuleDef)) return 'present';
    return index.modules.some((m) => m.name === AgentModuleDef.name)
      ? 'taken'
      : 'absent';
  }

  rules(): readonly GraphRule[] {
    const index = DefIndex.from(this.app.modules);
    return [
      new AgentAppRule({
        app: this.app.name,
        module: AgentProvider.moduleState(index),
        missing: this.manifest.operations
          .filter((operation) => index.moduleOf(operation) === undefined)
          .map((operation) => operation.name),
      }),
    ];
  }
}
