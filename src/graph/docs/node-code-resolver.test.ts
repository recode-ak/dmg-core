import { describe, expect, it } from 'bun:test';
import { ExampleAppDef } from '../../testing/example/platform/domain/example.app';
import { AppGraph } from '../domain/app-graph';
import type { GraphApp } from '../domain/graph-app.types';
import type { GraphNode } from '../graph.types';
import { CodePaths } from './code-paths';
import { defaultLayout, TODO_CODE } from './docs.test-kit';
import { NodeCodeResolver } from './node-code-resolver';

const EXAMPLE: GraphApp = { def: ExampleAppDef };
const CREATE_TASK = 'example/todo/createTask';
const NO_UC_DOMAIN =
  'нет `*.uc.ts` для «createTask» под src/platform/domain/todo';
const NO_UC_BACKEND = 'нет `*.uc.ts` для «createTask» под src/backend/todo';

const setup = (app: GraphApp, files?: readonly string[]) => {
  const appGraph = new AppGraph(app);
  const paths =
    files === undefined ? undefined : CodePaths.of(defaultLayout(), files);
  const graph = appGraph.build();
  return {
    graph,
    resolver: NodeCodeResolver.of(appGraph.providers(), paths),
    node: (id: string): GraphNode => {
      const found = graph.node(id);
      if (found === undefined) throw new Error(`Нет узла «${id}»`);
      return found;
    },
  };
};

describe('NodeCodeResolver.resolve', () => {
  it('«не ищется» (поставщик код не объявил) и «найдено» (пути без причин)', () => {
    const { resolver, node } = setup(EXAMPLE, Object.values(TODO_CODE));
    expect(resolver.resolve(node('example/todo/task/created'))).toEqual({
      searched: false,
      paths: [],
      reasons: [],
    });
    expect(resolver.resolve(node(CREATE_TASK))).toEqual({
      searched: true,
      paths: [TODO_CODE.ucDomain, TODO_CODE.ucBackend],
      reasons: [],
    });
  });

  it('промах: частичный оставляет найденный путь и причину слота, полный — только причины', () => {
    const partial = setup(EXAMPLE, [TODO_CODE.ucDomain]);
    expect(partial.resolver.resolve(partial.node(CREATE_TASK))).toEqual({
      searched: true,
      paths: [TODO_CODE.ucDomain],
      reasons: [NO_UC_BACKEND],
    });
    const empty = setup(EXAMPLE, []);
    expect(empty.resolver.resolve(empty.node(CREATE_TASK))).toEqual({
      searched: true,
      paths: [],
      reasons: [NO_UC_DOMAIN, NO_UC_BACKEND],
    });
  });
});

describe('NodeCodeResolver.coverage', () => {
  it('считает только искомые узлы; найденные уходят из промахов, промахи — по id', () => {
    const { resolver, graph } = setup(EXAMPLE, Object.values(TODO_CODE));
    const { total, misses } = resolver.coverage(graph.nodes());
    const ids = misses.map((miss) => miss.id);
    expect(total).toBe(16);
    expect(ids).toEqual([...ids].sort());
    for (const found of [CREATE_TASK, 'example/todo', 'example/todo/task']) {
      expect(ids).not.toContain(found);
    }
    expect(
      misses.find((m) => m.id === 'example/todo/assignTask')?.reasons,
    ).toEqual([
      'нет `*.uc.ts` для «assignTask» под src/platform/domain/todo',
      'нет `*.uc.ts` для «assignTask» под src/backend/todo',
    ]);
  });

  it('`of` без индекса: все искомые узлы — промахи, пути пусты', () => {
    const { resolver, graph, node } = setup(EXAMPLE);
    const { total, misses } = resolver.coverage(graph.nodes());
    expect(total).toBe(16);
    expect(misses).toHaveLength(16);
    for (const miss of misses) expect(miss.reasons.length).toBeGreaterThan(0);
    const code = resolver.resolve(node(CREATE_TASK));
    expect(code.searched).toBe(true);
    expect(code.paths).toEqual([]);
    expect(code.reasons.length).toBeGreaterThan(0);
  });
});
