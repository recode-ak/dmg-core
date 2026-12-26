import { describe, expect, it } from 'bun:test';
import { ArchChecker } from '#core/arch/index';
import { AppGraph, GraphQuery } from '#core/graph/index';
import { ExampleArch } from '../example.arch';
import { ExampleGraph } from '../example.graph';
import { FeedExampleGraph } from './feed-example.graph';

const EVENT = 'example-tasks/users/user/removed';
const REACTION = 'example-tasks/todo/releaseRemovedUserTasks';

describe('учебный пример ленты', () => {
  const graph = new AppGraph(FeedExampleGraph).build();

  it('событие — внешнего модуля и exposed, реакция подписана на него', () => {
    expect(graph.node(EVENT)?.props).toMatchObject({ exposed: true });
    expect(graph.node('example-tasks/users')?.props).toMatchObject({
      external: true,
    });
    expect(
      graph.incoming(EVENT).map((edge) => [edge.kind, edge.from]),
    ).toContainEqual(['subscribes', REACTION]);
  });

  it('impact модуля users называет реакцию и задание', () => {
    const users = graph.node('example-tasks/users');
    if (users === undefined) throw new Error('нет узла users');
    const { dependents, launches } = new GraphQuery(graph).impact(users);
    expect(launches.map((row) => row.node.id)).toContain(REACTION);
    expect(dependents.map((row) => row.node.id)).toContain(
      'example-tasks/todo/releaseInactiveAssignees',
    );
  });

  it('arch:check чист, кроме файлов процессов основной раскладки (MAN-17)', () => {
    const report = ArchChecker.of({
      ...ExampleArch,
      ...FeedExampleGraph,
    }).report();
    // Раскладка — основного примера, а процесс с операцией внешнего модуля
    // невозможен: приложение читателя процессов не берёт.
    const absent = (file: string) =>
      `MAN-17: файл platform/domain/processes/${file}.process.ts: процесса с таким именем нет в AppDef.processes`;
    expect(report).toEqual([absent('task-path'), absent('task-release')]);
  });

  it('у основного примера событие не внешнего модуля', () => {
    const main = new AppGraph(ExampleGraph).build();
    expect(main.node('example/users')?.props).toMatchObject({
      external: false,
    });
  });
});
