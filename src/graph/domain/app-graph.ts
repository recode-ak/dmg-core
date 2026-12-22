import type { Graph } from '../graph';
import { GraphBuilder } from '../graph-builder';
import { GraphDocument } from '../graph-document';
import type { GraphProvider } from '../graph-provider';
import { DomainProvider } from './domain-provider';
import type { GraphApp } from './graph-app.types';
import { ProcessProvider } from './process-provider';

/** Граф приложения (D-95): домен, процессы и поставщики из `GraphApp`. */
export class AppGraph {
  constructor(private readonly app: GraphApp) {}

  build(): Graph {
    const builder = new GraphBuilder();
    for (const provider of this.providers()) builder.add(provider);
    return builder.build();
  }

  /**
   * Поставщики графа: домен первым, затем процессы — если они есть (D-168), —
   * затем поставщики приложения.
   */
  providers(): readonly GraphProvider[] {
    const { def, providers = [] } = this.app;
    return [
      new DomainProvider(def),
      ...(def.processes.length === 0 ? [] : [new ProcessProvider(def)]),
      ...providers,
    ];
  }

  /** Документ формата 1; шапка `app` — имя `AppDef` и переданная версия. */
  document(version: string): GraphDocument {
    return GraphDocument.of(this.build(), {
      app: { name: this.app.def.name, version },
    });
  }
}
