import { describe, expect, it } from 'bun:test';
import manifest from '../../../package.json' with { type: 'json' };
import { ExampleActors } from '../../testing/example/platform/domain/example.actors';
import { ExampleAppDef } from '../../testing/example/platform/domain/example.app';
import {
  CreateTaskUcDef,
  TodoModuleDef,
} from '../../testing/example/platform/domain/todo/contract';
import { UsersModuleDef } from '../../testing/example/platform/domain/users/contract';
import { GraphBuilder } from '../graph-builder';
import { GraphDocument } from '../graph-document';
import { GraphError } from '../graph-error';
import type { GraphErrorCode } from '../graph-error.types';
import { GraphQuery } from '../query/graph-query';
import { AppGraph } from './app-graph';
import { DomainProvider } from './domain-provider';
import { appOf, BUILDABLE, brokenProcess, stage } from './process.fixture';
import { PROCESS_PROVIDER } from './process-kinds';

const exampleGraph = () => new AppGraph({ def: ExampleAppDef }).build();

describe('ProcessProvider: узлы и рёбра процессов', () => {
  it('узлы процесса и этапа `work` — целиком, порядок этапов авторский', () => {
    const graph = exampleGraph();
    expect(graph.node('example/task-path')).toEqual({
      id: 'example/task-path',
      kind: 'process',
      label: 'Путь задачи',
      description: 'От записи в список до архива.',
      visible: false,
      parent: 'example',
      provider: PROCESS_PROVIDER,
      props: {
        outcomes: [{ name: 'archived', label: 'Задача в архиве' }],
        stages: ['written', 'agreed', 'assigned', 'work', 'cleanup'],
      },
    });
    expect(graph.node('example/task-path/work')).toEqual({
      id: 'example/task-path/work',
      kind: 'processStage',
      label: 'Задача в работе',
      description: 'Её делают, пока не отметят выполненной.',
      visible: false,
      parent: 'example/task-path',
      provider: PROCESS_PROVIDER,
      props: {
        who: [
          { name: 'owner', label: ExampleActors.owner },
          { name: 'assignee', label: ExampleActors.assignee },
        ],
        outside: false,
        operations: ['todo/completeTask', 'todo/completeTasks'],
        next: [{ when: 'выполнена', to: 'cleanup' }],
        nested: [
          {
            process: 'task-release',
            outcomes: [
              { name: 'returned', to: 'work' },
              { name: 'gone', outcome: 'archived' },
            ],
          },
        ],
      },
    });
    expect(graph.providers.map((p) => [p.name, p.version])).toContainEqual([
      PROCESS_PROVIDER,
      manifest.version,
    ]);
  });

  it('рёбра performs и nests учебных процессов — полным списком', () => {
    const edges = exampleGraph()
      .edges()
      .filter((e) => e.provider === PROCESS_PROVIDER)
      .map((e) => `${e.from} ${e.kind} ${e.to}`);
    expect(edges).toEqual([
      'example/task-path/assigned performs example/todo/assignTask',
      'example/task-path/cleanup performs example/todo/archiveDoneTasks',
      'example/task-path/work nests example/task-release',
      'example/task-path/work performs example/todo/completeTask',
      'example/task-path/work performs example/todo/completeTasks',
      'example/task-path/written performs example/todo/createTask',
      'example/task-release/release performs example/todo/releaseInactiveAssignees',
      'example/task-release/release performs example/todo/releaseRemovedUserTasks',
      'example/task-release/removal performs example/users/removeUser',
    ]);
  });

  it.each([
    ['без processes', {}],
    ['processes: []', { processes: [] }],
  ])('%s — граф тот же, что у одного DomainProvider', (_name, extra) => {
    const def = appOf([]);
    const app = Object.assign(def, extra);
    const header = { app: { name: 'example', version: '1' } };
    const only = new GraphBuilder().add(new DomainProvider(app)).build();
    const appGraph = new AppGraph({ def: app });
    expect(appGraph.providers()).toHaveLength(1);
    expect(appGraph.document('1').serialize()).toBe(
      GraphDocument.of(only, header).serialize(),
    );
  });

  it('монтирование дважды под разные узлы: рёбра внутри своей копии, props прежние', () => {
    const host = new GraphBuilder()
      .add({
        name: 'host',
        version: '1',
        kinds: () => ({
          nodes: [{ kind: 'system', label: 'Система', description: 'Узел.' }],
          edges: [],
        }),
        contribute: () => ({
          nodes: ['system', 'system/other'].map((id) => ({
            kind: 'system',
            id,
            label: id,
            description: id,
          })),
          edges: [],
        }),
      })
      .build();
    const child = exampleGraph();
    const graph = host.mount(child, 'system').mount(child, 'system/other');
    const props = child.node('example/task-path/work')?.props;
    for (const prefix of ['system', 'system/other']) {
      const stageId = `${prefix}/example/task-path/work`;
      expect(graph.node(stageId)?.props).toEqual(props ?? {});
      expect(graph.outgoing(stageId).map((e) => e.to)).toEqual([
        `${prefix}/example/task-release`,
        `${prefix}/example/todo/completeTask`,
        `${prefix}/example/todo/completeTasks`,
      ]);
    }
  });

  it('show createTask — «Выполняет» от этапа; impact — этап на глубине 1, процесс на 2', () => {
    const graph = exampleGraph();
    const query = new GraphQuery(graph);
    const uc = graph.node('example/todo/createTask');
    if (!uc) throw new Error('нет узла');
    const performs = query
      .show(uc)
      .incoming.find((g) => g.edge.kind === 'performs');
    expect(performs?.edge.label).toBe('Выполняет');
    expect(performs?.ends.map((e) => e.id)).toEqual([
      'example/task-path/written',
    ]);
    const depths = query
      .impact(uc)
      .dependents.map((row) => [row.node.id, row.depth]);
    expect(depths).toContainEqual(['example/task-path/written', 1]);
    expect(depths).toContainEqual(['example/task-path', 2]);
  });

  const code = (build: () => unknown): GraphErrorCode | unknown => {
    try {
      build();
    } catch (error) {
      return error instanceof GraphError ? error.code : error;
    }
    return 'построен';
  };

  const failing = (stages: Record<string, unknown>, name?: string) =>
    appOf([brokenProcess(stages, name)]);

  it.each([
    ['этап `a/b`', () => failing({ 'a/b': stage() }), 'unknown-parent'],
    ['этап `этап`', () => failing({ этап: stage() }), 'invalid-id'],
    ['процесс `my process`', () => failing({}, 'my process'), 'invalid-id'],
    [
      'вложенный с плохим именем',
      () => {
        const inner = brokenProcess({}, 'bad name');
        return appOf([
          brokenProcess({
            a: stage({ nested: { process: inner, outcomes: {} } }),
          }),
        ]);
      },
      'invalid-id',
    ],
    ['имя модуля', () => failing({}, 'todo'), 'duplicate-node'],
    [
      'процесс дважды',
      () => {
        const def = brokenProcess({ a: stage() });
        return appOf([def, def]);
      },
      'duplicate-node',
    ],
  ])('%s — GraphError %s', (_name, app, expected) => {
    expect(code(() => new AppGraph({ def: app() }).build())).toBe(expected);
  });

  it.each(BUILDABLE)('%s — граф строится', (_name, app) => {
    expect(code(() => new AppGraph({ def: app() }).build())).toBe('построен');
  });

  it('операция дважды — одна в props, одно ребро; вне модулей — id целиком', () => {
    const def = appOf(
      [
        brokenProcess({
          a: stage({ operations: [CreateTaskUcDef, CreateTaskUcDef] }),
        }),
      ],
      [TodoModuleDef, UsersModuleDef],
    );
    const graph = new AppGraph({ def }).build();
    expect(graph.node('example/probe/a')?.props.operations).toEqual([
      'todo/createTask',
    ]);
    expect(graph.outgoing('example/probe/a')).toHaveLength(1);
    const foreign = new AppGraph({
      def: appOf(
        [brokenProcess({ a: stage({ operations: [CreateTaskUcDef] }) })],
        [UsersModuleDef],
      ),
    }).build();
    const [edge] = foreign.outgoing('example/probe/a');
    expect(edge?.to).toBe('dmg-core/orphan/useCase/createTask');
    expect(foreign.node('example/probe/a')?.props.operations).toEqual([
      edge?.to,
    ]);
  });
});
