import type { GraphKinds } from '../../graph/kind-registry.types';

/** Имя поставщика агента в документе графа. */
export const AGENT_PROVIDER = 'dmg-core-agent';

/** Связь агента с тем, что он читает; узлов у поставщика нет. */
export const AGENT_READS = 'agentReads';

export const AGENT_KINDS: GraphKinds = {
  nodes: [],
  edges: [
    {
      kind: AGENT_READS,
      label: 'Читает для агента',
      description: 'Операция открыта агенту: отвечая на вопрос, он читает ею.',
      impact: 'calls',
    },
  ],
};
