// bun work/works/2026-12-28-mutate-faster/probes/visible-print.ts
// У какого вида Def переворот `visible` меняет страницы состояния. Подмена — в узлах графа.
import { PortalAppDef } from '../../../../src/graph/domain/domain-provider.fixture';
import { ExampleAppDef } from '../../../../src/testing/example/platform/domain/example.app';
import { StateDocs } from '../../../../src/graph/docs/state-docs';
import { Graph } from '../../../../src/graph/graph';

const nodes = Graph.prototype.nodes;
const get = Graph.prototype.get;
const render = (app: never) => new StateDocs({ def: app }).files().map((f) => f.path + f.text).join('\n');
for (const app of [PortalAppDef, ExampleAppDef]) {
  const before = render(app as never);
  const kinds = new Set<string>();
  let flip = '';
  const turn = <T extends { kind: string; visible: boolean }>(n: T): T => (n.kind === flip ? { ...n, visible: !n.visible } : n);
  Graph.prototype.nodes = function (this: Graph, ...a: never[]) {
    return (nodes.apply(this, a) as never[]).map((n: never) => { kinds.add((n as { kind: string }).kind); return turn(n); }) as never;
  } as never;
  Graph.prototype.get = function (this: Graph, ...a: never[]) { const n = get.apply(this, a as never); return n && turn(n as never); } as never;
  render(app as never);
  for (flip of [...kinds]) console.log(flip, render(app as never) === before ? 'НЕ печатает' : 'печатает');
  flip = ''; Graph.prototype.nodes = nodes; Graph.prototype.get = get;
}
