import type { Graph } from '../graph';
import { GraphBuilder } from '../graph-builder';
import { GraphDocument } from '../graph-document';
import type { GraphProvider } from '../graph-provider';
import { DomainProvider } from './domain-provider';
import type { GraphApp } from './graph-app.types';

/** Граф приложения (D-95): поставщик домена плюс поставщики из `GraphApp`. */
export class AppGraph {
  constructor(private readonly app: GraphApp) {}

  build(): Graph {
    const builder = new GraphBuilder();
    for (const provider of this.providers()) builder.add(provider);
    return builder.build();
  }

  /** Поставщики графа: домен первым, затем поставщики приложения. */
  providers(): readonly GraphProvider[] {
    return [new DomainProvider(this.app.def), ...(this.app.providers ?? [])];
  }

  /** Документ формата 1; шапка `app` — имя `AppDef` и переданная версия. */
  document(version: string): GraphDocument {
    return GraphDocument.of(this.build(), {
      app: { name: this.app.def.name, version },
    });
  }
}
