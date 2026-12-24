import { join } from 'node:path';
import type { ArchApp } from '#core/arch/index';
import { ExampleArch } from '../example.arch';
import { AgentExampleGraph } from './agent-example.graph';

/**
 * Проверки учебного приложения с агентом: раскладка — учебная, состав и вход
 * графа — свои. Файл лежит вне каталогов слоёв.
 */
export const AgentExampleArch: ArchApp = {
  ...ExampleArch,
  ...AgentExampleGraph,
  graphEntry: join(import.meta.dir, 'agent-example.graph.ts'),
};
