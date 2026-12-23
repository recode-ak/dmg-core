import { consequences } from './cascade';
import { type Entry, entries } from './entries';
import { isQuery } from './kinds';
import { uniqueBy } from './unique-by';
import type { WebGraph } from './web-graph';
import type { WebNode } from './web-graph.types';

/** Дело этапа: операция, где её нажимают, что она меняет и что после неё приходит людям. */
export interface StageAct {
  readonly operation: WebNode;
  readonly entries: readonly Entry[];
  readonly byPerson: boolean;
  readonly data: readonly { readonly node: WebNode; readonly soft: boolean }[];
  /** `maybe` — у события несколько сообщений: какие уйдут, граф не говорит. */
  readonly notes: readonly {
    readonly node: WebNode;
    readonly maybe: boolean;
  }[];
}

/** Что делают на этапе пути: люди — первыми. */
export function stageWork(g: WebGraph, stageId: string): StageAct[] {
  const acts = g
    .targets(stageId, 'performs')
    .filter((op) => !isQuery(op))
    .map((operation): StageAct => {
      const found = entries(g, operation.id);
      const steps = consequences(g, operation.id);
      const at = (id: string): WebNode[] => {
        const node = g.node(id);
        return node ? [node] : [];
      };
      const notes = steps
        .filter((l) => l.role === 'emits')
        .flatMap((l) => {
          const all = consequences(g, l.to).filter(
            (n) => n.role === 'notifies',
          );
          return all.flatMap((n) =>
            at(n.to).map((node) => ({ node, maybe: all.length > 1 })),
          );
        });
      return {
        operation,
        entries: found,
        byPerson:
          found.some((e) => e.via !== 'signal') ||
          (operation.kind === 'useCase' &&
            (operation.props.callers ?? []).some((who) => who !== 'system')),
        data: steps
          .filter((l) => l.role === 'touches')
          .flatMap((l) =>
            at(l.to).map((node) => ({ node, soft: Boolean(l.soft) })),
          ),
        notes: uniqueBy(notes, (n) => n.node.id),
      };
    });
  return acts.sort((a, b) => Number(b.byPerson) - Number(a.byPerson));
}
