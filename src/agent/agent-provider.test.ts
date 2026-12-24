import { describe, expect, it } from 'bun:test';
import { ProviderRuleChecker } from '../arch/provider-rule-checker';
import { AppDef } from '../domain/contracts/app-def';
import { type AnyModuleDef, ModuleDef } from '../domain/contracts/module-def';
import { AppGraph } from '../graph/domain/app-graph';
import {
  GetUserUcDef,
  ListTasksUcDef,
  TodoModuleDef,
  UsersModuleDef,
} from '../testing/example/index';
import { AgentModuleDef } from './agent.module';
import { AgentManifest, type AnyAgentManifest } from './agent-manifest';
import { AgentProvider } from './graph/agent-provider';

const manifest = AgentManifest.define({
  operations: [ListTasksUcDef, GetUserUcDef],
});

const appOf = (modules: readonly AnyModuleDef[]) =>
  AppDef.define({
    name: 'shop',
    label: 'Приложение',
    description: 'Для теста поставщика агента.',
    modules,
  });

const build = (
  modules: readonly AnyModuleDef[],
  spec: AnyAgentManifest = manifest,
) => {
  const app = appOf(modules);
  return {
    def: app,
    providers: [new AgentProvider(app, spec)],
  };
};

const edges = (modules: readonly AnyModuleDef[]) =>
  new AppGraph(build(modules))
    .build()
    .edges()
    .filter((edge) => edge.provider === 'dmg-core-agent')
    .map(({ kind, from, to }) => `${kind} ${from} → ${to}`);

const findings = (modules: readonly AnyModuleDef[]) =>
  new ProviderRuleChecker(build(modules)).check().map((v) => v.format());

describe('AgentProvider', () => {
  it('рёбра agentReads от ask к каждой открытой операции; узлов не добавляет', () => {
    const modules = [TodoModuleDef, UsersModuleDef, AgentModuleDef];
    expect(edges(modules)).toEqual([
      'agentReads shop/agent/ask → shop/todo/listTasks',
      'agentReads shop/agent/ask → shop/users/getUser',
    ]);
    expect(findings(modules)).toEqual([]);
    const graph = new AppGraph(build(modules)).build();
    expect(
      graph.nodes().filter((n) => n.provider === 'dmg-core-agent'),
    ).toEqual([]);
    expect(
      graph.providers.find((p) => p.name === 'dmg-core-agent')?.edgeKinds,
    ).toMatchObject([
      { kind: 'agentReads', label: 'Читает для агента', impact: 'calls' },
    ]);
  });

  it('модуля agent нет — рёбер нет, AGT-02 говорит, что добавить', () => {
    const modules = [TodoModuleDef, UsersModuleDef];
    expect(edges(modules)).toEqual([]);
    expect(findings(modules)).toEqual([
      'AGT-02: модуля agent нет в приложении shop: добавь AgentModuleDef в modules',
    ]);
  });

  it.each([
    [
      'свой модуль с именем agent',
      ModuleDef.define({
        name: 'agent',
        label: 'Агент по продажам',
        description: 'Свой модуль продукта.',
        dependsOn: [],
        aggregates: [],
        useCases: [],
        reactions: [],
        jobs: [],
      }),
    ],
    ['копия AgentModuleDef', ModuleDef.define({ ...AgentModuleDef })],
  ])('%s — AGT-02 говорит, что имя занято, а не «добавь»', (_name, own) => {
    const modules = [TodoModuleDef, UsersModuleDef, own];
    expect(edges(modules)).toEqual([]);
    expect(findings(modules)).toEqual([
      'AGT-02: имя agent в приложении shop занято своим модулем: модуль агента берётся из dmg-core/agent как есть (AgentModuleDef), свой переименуй',
    ]);
  });

  it('операции нет в приложении — AGT-02 на неё, ребра к ней нет', () => {
    const modules = [UsersModuleDef, AgentModuleDef];
    expect(edges(modules)).toEqual([
      'agentReads shop/agent/ask → shop/users/getUser',
    ]);
    expect(findings(modules)).toEqual([
      'AGT-02: операция listTasks открыта агенту, но её нет в приложении shop: добавь её модуль в modules или убери из описания',
    ]);
  });

  it('нет и модуля agent, и операции — одна строка, о модуле', () => {
    expect(findings([UsersModuleDef])).toEqual([
      'AGT-02: модуля agent нет в приложении shop: добавь AgentModuleDef в modules',
    ]);
  });
});
