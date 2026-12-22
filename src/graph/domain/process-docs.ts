import * as v from 'valibot';
import { PROCESSES_DIR } from '../../domain/process/processes-dir';
import type { GraphDocsContext, GraphDocsKind } from '../docs/graph-docs.types';
import { MarkdownText } from '../docs/markdown-text';
import type { GraphNode } from '../graph.types';
import { PROCESS_SCHEMA, PROCESS_STAGE_SCHEMA } from './process-kinds';

type Stage = v.InferOutput<typeof PROCESS_STAGE_SCHEMA>;
type Target = { readonly to?: string; readonly outcome?: string };
type Nested = Stage['nested'][number];

/** Что раздел знает о своём процессе: узел, исходы по именам и контекст. */
type Flow = {
  readonly process: GraphNode;
  readonly outcomes: ReadonlyMap<string, string>;
  readonly context: GraphDocsContext;
};

/**
 * Раскладка видов процесса для `docs gen`: процесс — страница с разделом
 * «Ход», этап — строка. Граф неполон (сломанный Def) — раздел не падает:
 * чего нет, то названо именем.
 * @see src/graph/docs/state-docs.process.test.ts
 */
export class ProcessDocs {
  private static readonly CONTINUES = 'этап продолжается';

  kinds(): readonly GraphDocsKind[] {
    return [
      {
        kind: 'process',
        owns: ['outcomes', 'stages'],
        section: (node, context) => this.section(node, context),
        code: (node, lookup) =>
          lookup.find({
            place: 'domainRoot',
            within: PROCESSES_DIR,
            name: node.id.slice(node.id.lastIndexOf('/') + 1),
            suffix: 'process',
          }),
      },
      {
        kind: 'processStage',
        layout: 'row',
        owns: ['who', 'outside', 'operations', 'next', 'nested'],
      },
    ];
  }

  private section(
    node: GraphNode,
    context: GraphDocsContext,
  ): readonly string[] {
    const { outcomes, stages } = v.parse(PROCESS_SCHEMA, node.props);
    const flow: Flow = {
      process: node,
      outcomes: new Map(outcomes.map((o) => [o.name, o.label])),
      context,
    };
    const labels = outcomes.map((o) => `**${o.label}**`).join(', ');
    return MarkdownText.blocks([
      [new MarkdownText(2).heading('Ход')],
      [`Исходы: ${labels === '' ? '—' : labels}`],
      stages.flatMap((name, i) => this.stage(flow, name, `${i + 1}. `)),
    ]);
  }

  private stage(flow: Flow, name: string, marker: string): string[] {
    const id = `${flow.process.id}/${name}`;
    const node = flow.context.graph.node(id);
    if (node === undefined) return [`${marker}\`${name}\``];
    const stage = v.parse(PROCESS_STAGE_SCHEMA, node.props);
    const who = stage.who.map((actor) => actor.label).join(', ');
    const outside = stage.outside ? ' · вне программы' : '';
    const indent = ' '.repeat(marker.length);
    return [
      `${marker}${flow.context.link(id)} — ${who}${outside}`,
      ...stage.next.map(
        (t) => `${indent}- ${t.when} → ${this.target(flow, t)}`,
      ),
      ...stage.nested.map(
        (nested) => `${indent}- ${this.nested(flow, name, nested)}`,
      ),
    ];
  }

  private nested(flow: Flow, stage: string, nested: Nested): string {
    const { graph, link } = flow.context;
    // Имя вложенного — относительно приложения: приставка монтирования у
    // него та же, что у самого процесса.
    const id = `${flow.process.parent}/${nested.process}`;
    const node = graph.node(id);
    const inner =
      node?.kind === 'process'
        ? v.parse(PROCESS_SCHEMA, node.props).outcomes
        : [];
    const labels = new Map(inner.map((o) => [o.name, o.label]));
    const outcomes = nested.outcomes.map((o) => {
      const target =
        o.to === stage ? ProcessDocs.CONTINUES : this.target(flow, o);
      return `${labels.get(o.name) ?? o.name} → ${target}`;
    });
    return `вложен ${link(id)}: ${outcomes.join('; ')}`;
  }

  /** Этап — подписью, исход процесса — жирным; цели нет — `—`. */
  private target(flow: Flow, { to, outcome }: Target): string {
    if (to !== undefined) {
      const node = flow.context.graph.node(`${flow.process.id}/${to}`);
      return node?.label ?? `\`${to}\``;
    }
    if (outcome === undefined) return '—';
    return `**${flow.outcomes.get(outcome) ?? outcome}**`;
  }
}
