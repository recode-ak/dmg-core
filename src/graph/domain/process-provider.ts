import manifest from '../../../package.json' with { type: 'json' };
import type { AnyAppDef } from '../../domain/contracts/app-def';
import type {
  AnyProcessDef,
  NormalizedStage,
  ProcessTarget,
} from '../../domain/process/process-def.types';
import type { GraphDocsKind } from '../docs/graph-docs.types';
import type { GraphEdgeInput, GraphNodeInput } from '../graph.types';
import type { GraphContribution, GraphProvider } from '../graph-provider';
import type { GraphKinds } from '../kind-registry.types';
import { DomainIds } from './domain-ids';
import { ProcessDocs } from './process-docs';
import { PROCESS_KINDS, PROCESS_PROVIDER } from './process-kinds';

/**
 * Поставщик процессов (D-156): узлы процессов и этапов, рёбра «выполняет» и
 * «вкладывает». Свойства — из `normalize()`, ссылки на операции и вложенный
 * процесс — из самого Def. Смысл процесса не проверяет.
 * @see src/graph/domain/process-provider.test.ts
 */
export class ProcessProvider implements GraphProvider {
  readonly name = PROCESS_PROVIDER;
  readonly version: string = manifest.version;
  private readonly ids: DomainIds;

  constructor(private readonly app: AnyAppDef) {
    this.ids = new DomainIds(app);
  }

  kinds(): GraphKinds {
    return PROCESS_KINDS;
  }

  docs(): readonly GraphDocsKind[] {
    return new ProcessDocs().kinds();
  }

  contribute(): GraphContribution {
    const nodes: GraphNodeInput[] = [];
    const edges: GraphEdgeInput[] = [];
    for (const def of this.app.processes) this.process(def, nodes, edges);
    return { nodes, edges };
  }

  private process(
    def: AnyProcessDef,
    nodes: GraphNodeInput[],
    edges: GraphEdgeInput[],
  ): void {
    const { label, description, visible, outcomes, stages } = def.normalize();
    nodes.push({
      kind: 'process',
      id: this.ids.process(def),
      label,
      description,
      visible,
      props: { outcomes, stages: stages.map((stage) => stage.name) },
    });
    for (const form of stages) this.stage(def, form, nodes, edges);
  }

  private stage(
    def: AnyProcessDef,
    form: NormalizedStage,
    nodes: GraphNodeInput[],
    edges: GraphEdgeInput[],
  ): void {
    const id = this.ids.processStage(def, form.name);
    const stage = def.stages[form.name];
    const operations = [
      ...new Set(stage?.operations.map((op) => this.ids.operation(op))),
    ];
    nodes.push({
      kind: 'processStage',
      id,
      label: form.label,
      description: form.description,
      visible: def.visible,
      props: {
        who: form.who,
        outside: form.outside,
        operations: operations.map((op) => this.relative(op)),
        next: form.next.map((t) => ({
          when: t.when,
          ...ProcessProvider.target(t),
        })),
        nested: form.nested.map((nested) => ({
          process: nested.process,
          outcomes: nested.outcomes.map((o) => ({
            name: o.name,
            ...ProcessProvider.target(o),
          })),
        })),
      },
    });
    for (const to of operations) {
      edges.push({ kind: 'performs', from: id, to });
    }
    if (stage?.nested !== undefined) {
      const to = this.ids.process(stage.nested.process);
      edges.push({ kind: 'nests', from: id, to });
    }
  }

  /** `id` без приставки приложения; внешний `id` операции вне модулей — целиком. */
  private relative(id: string): string {
    const prefix = `${this.ids.app()}/`;
    return id.startsWith(prefix) ? id.slice(prefix.length) : id;
  }

  // Ключ без значения в свойства не пишется: у цели без `to` и `outcome`
  // `normalize()` даёт `{ outcome: undefined }`.
  private static target(target: ProcessTarget): {
    to?: string;
    outcome?: string;
  } {
    if (target.to !== undefined) return { to: target.to };
    return target.outcome === undefined ? {} : { outcome: target.outcome };
  }
}
