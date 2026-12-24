// Запуск из корня репо: bun work/works/2026-12-24-telegram-agent/probes/package-module.ts
// Вопрос: что скажут проверки продукта на обычный (не external) модуль, чьи файлы лежат в пакете.
import * as v from 'valibot';
import { ArchChecker } from '#core/arch/arch-checker';
import { AppDef } from '#core/domain/contracts/app-def';
import { ModuleDef } from '#core/domain/contracts/module-def';
import { AppGraph } from '#core/graph/domain/app-graph';
import { DomainIds } from '#core/graph/domain/domain-ids';
import type { GraphProvider } from '#core/graph/graph-provider';
import { GraphQuery } from '#core/graph/query/graph-query';
import { ExampleArch } from '#core/testing/example/example.arch';
import { ExampleAppDef } from '#core/testing/example/platform/domain/example.app';
import {
  ListTasksUcDef,
  TodoModuleDef,
} from '#core/testing/example/platform/domain/todo/contract';
import { UsersModuleDef } from '#core/testing/example/platform/domain/users/contract';
import { RemoveUserUcDef } from '#core/testing/example/platform/domain/users/contract';

// Модуль пакета изображает паспорт с готовыми Def учебного users под другим именем.
const make = (external: boolean) =>
  ModuleDef.define({
    ...UsersModuleDef,
    name: 'agent',
    label: 'Агент',
    description: 'Проба: модуль из пакета.',
    external,
  } as never);

for (const external of [false, true]) {
  const agent = make(external);
  const def = AppDef.define({
    name: ExampleAppDef.name,
    label: ExampleAppDef.label,
    description: ExampleAppDef.description,
    modules: [TodoModuleDef, UsersModuleDef, agent],
  } as never);
  console.log(`== external: ${external}`);
  try {
    for (const line of ArchChecker.of({ ...ExampleArch, def }).report())
      console.log(line.replaceAll(process.cwd(), '.'));
  } catch (e) {
    console.log('бросок:', (e as Error).message);
  }
}

// Ребро «агент читает» от узла домена, поставленное чужим поставщиком.
const provider: GraphProvider = {
  name: 'dmg-core-agent',
  version: '0',
  kinds: () => ({
    nodes: [],
    edges: [
      {
        kind: 'agentReads',
        label: 'Читает для агента',
        description: 'Проба.',
        impact: 'calls',
      },
    ],
  }),
  contribute: () => {
    const ids = new DomainIds(ExampleAppDef);
    return {
      nodes: [],
      edges: [
        {
          kind: 'agentReads',
          from: ids.operation(RemoveUserUcDef),
          to: ids.operation(ListTasksUcDef),
        },
      ],
    };
  },
};
const graph = new AppGraph({ def: ExampleAppDef, providers: [provider] }).build();
const node = graph.node(new DomainIds(ExampleAppDef).operation(ListTasksUcDef));
if (node === undefined) throw new Error('нет узла');
console.log('== who-calls listTasks');
console.log(JSON.stringify(new GraphQuery(graph).whoCalls(node), null, 1));
void v;
