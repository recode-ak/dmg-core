import { describe, expect, it } from 'bun:test';
import { AgentModuleDef } from '#core/agent/index';
import { ArchChecker } from '#core/arch/index';
import { AppDef } from '#core/domain/contracts/app-def';
import { ModuleDef } from '#core/domain/contracts/module-def';
import { AppGraph, GraphQuery } from '#core/graph/index';
import { AgentExampleAppDef } from './agent-example.app';
import { AgentExampleArch } from './agent-example.arch';
import { AgentExampleGraph } from './agent-example.graph';

describe('учебный пример агента', () => {
  it('arch:check чист', () => {
    expect(ArchChecker.of(AgentExampleArch).report()).toEqual([]);
  });

  it('без отметки suppliedBy файлы модуля ждут в проекте — ARC-06', () => {
    const own = ModuleDef.define({
      ...AgentModuleDef,
      suppliedBy: undefined,
    });
    const def = AppDef.define({
      name: AgentExampleAppDef.name,
      label: AgentExampleAppDef.label,
      description: AgentExampleAppDef.description,
      modules: AgentExampleAppDef.modules.map((m) =>
        m === AgentModuleDef ? own : m,
      ),
      processes: AgentExampleAppDef.processes,
    });
    const lines = ArchChecker.of({
      ...AgentExampleArch,
      def,
      providers: [],
    }).report();
    expect(
      lines.filter((line) => line.startsWith('ARC-06: модуль agent: нет ')),
    ).toHaveLength(2);
  });

  it('who-calls listTasks называет agent/ask видом agentReads', () => {
    const graph = new AppGraph(AgentExampleGraph).build();
    const target = graph.node('example-agent/todo/listTasks');
    if (target === undefined) throw new Error('нет узла listTasks');
    const { total, groups } = new GraphQuery(graph).whoCalls(target);
    expect(total).toBe(1);
    expect(
      groups.map((g) => [g.edge.kind, g.callers.map((c) => c.id)]),
    ).toEqual([['agentReads', ['example-agent/agent/ask']]]);
  });

  it('вход dmg-core/testing/example-agent импортируется', async () => {
    const entry = await import('dmg-core/testing/example-agent');
    expect(Object.keys(entry).sort()).toEqual([
      'AGENT_EXAMPLE_PROMPT',
      'AGENT_EXAMPLE_RULES',
      'AgentExampleApp',
      'AgentExampleAppDef',
      'AgentExampleGraph',
      'AgentExampleHelpTools',
      'AgentExampleManifest',
      'ClaudeModel',
    ]);
  });

  it('вход dmg-core/agent отдаёт паспорт, Def и поставщика — без ArDef и state', async () => {
    const entry = await import('dmg-core/agent');
    expect(Object.keys(entry).sort()).toEqual([
      'AgentManifest',
      'AgentModuleDef',
      'AgentProvider',
      'AskUcDef',
      'EndTalkUcDef',
      'ForgetTalksJobDef',
      'GetAnswerUcDef',
    ]);
  });
});
