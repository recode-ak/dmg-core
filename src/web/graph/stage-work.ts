import { consequences, type Link } from './cascade';
import { byPerson, type Entry, entries } from './entries';
import { EDGE, isQuery } from './kinds';
import type { WebGraph } from './web-graph';
import type { WebNode } from './web-graph.types';

/** Что меняется или приходит от дела этапа. */
export interface StageEffect {
  readonly node: WebNode;
  /** Операция, которую дело вызвало: след — от неё, а не от самого дела. */
  readonly via?: WebNode;
}

/** Дело этапа: операция, где её нажимают, что она меняет и что после неё приходит людям. */
export interface StageAct {
  readonly operation: WebNode;
  readonly entries: readonly Entry[];
  readonly byPerson: boolean;
  readonly data: readonly (StageEffect & { readonly soft: boolean })[];
  /** `maybe` — событий или сообщений о нём несколько: какие будут, граф не говорит. */
  readonly notes: readonly (StageEffect & { readonly maybe: boolean })[];
}

/** Что делают на этапе пути: люди — первыми. */
export function stageWork(g: WebGraph, stageId: string): StageAct[] {
  const acts = g
    .targets(stageId, EDGE.performs)
    .filter((op) => !isQuery(op))
    .map(
      (operation): StageAct => ({
        operation,
        entries: entries(g, operation.id),
        byPerson: byPerson(g, operation),
        ...effectsOf(g, operation),
      }),
    );
  return acts.sort((a, b) => Number(b.byPerson) - Number(a.byPerson));
}

/** Следы операции и всего, что она вызывает, — теми же шагами, что у каскада. */
function effectsOf(
  g: WebGraph,
  operation: WebNode,
): Pick<StageAct, 'data' | 'notes'> {
  const data = new Map<string, StageAct['data'][number]>();
  const notes = new Map<string, StageAct['notes'][number]>();
  const queue = [operation];
  for (const op of queue) {
    const steps = consequences(g, op.id);
    const ends = (all: readonly Link[], role: Link['role']) =>
      all
        .filter((link) => link.role === role)
        .flatMap(({ to, soft = false }) => {
          const node = g.node(to);
          return node ? [{ node, soft }] : [];
        });
    const via = op === operation ? {} : { via: op };
    // Один след двумя дорогами: несомненная важнее, при равных — короткая.
    for (const { node, soft } of ends(steps, 'touches')) {
      const known = data.get(node.id);
      if (!known || (known.soft && !soft))
        data.set(node.id, { node, soft, ...via });
    }
    for (const event of ends(steps, 'emits')) {
      const heard = ends(consequences(g, event.node.id), 'notifies');
      const maybe = event.soft || heard.length > 1;
      for (const { node } of heard)
        if (!notes.has(node.id)) notes.set(node.id, { node, maybe, ...via });
    }
    for (const { node } of ends(steps, 'calls'))
      if (!queue.includes(node)) queue.push(node);
  }
  return { data: [...data.values()], notes: [...notes.values()] };
}
