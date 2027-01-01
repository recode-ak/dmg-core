import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { GRAPH_FORMAT } from '../graph/graph-document';
import type { WebDocument } from '../web/graph/web-graph.types';

/** Документ графа из файла или причина отказа — без имени команды впереди. */
export type ReadGraph =
  | { readonly ok: true; readonly graph: WebDocument }
  | { readonly ok: false; readonly reason: string };

/**
 * Готовый `graph.json` с диска: его читают `web --from` и `map`, отказы у них
 * одни.
 * @see src/cli/graph-file.test.ts
 */
export class GraphFile {
  constructor(private readonly root: string) {}

  /** `name` — путь, как его назвал человек */
  async read(name: string): Promise<ReadGraph> {
    const path = resolve(this.root, name);
    const text = await readFile(path, 'utf8').catch(() => undefined);
    if (text === undefined) return { ok: false, reason: `нет файла ${name}` };
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, reason: `${name} — не JSON` };
    }
    if (!isGraph(json)) {
      return {
        ok: false,
        reason: `${name} — не документ графа формата ${GRAPH_FORMAT}; собери его dmg-core graph`,
      };
    }
    return { ok: true, graph: json };
  }
}

/** Всё, что страница читает без оглядки: шапка, узлы со свойствами, связи, виды. */
function isGraph(json: unknown): json is WebDocument {
  return (
    isRecord(json) &&
    json.format === GRAPH_FORMAT &&
    hasTexts(json.app, ['name', 'version']) &&
    isListOf(
      json.nodes,
      (node) =>
        hasTexts(node, ['id', 'kind', 'label', 'description']) &&
        isRecord(node.props),
    ) &&
    isListOf(json.edges, (edge) => hasTexts(edge, ['kind', 'from', 'to'])) &&
    isListOf(
      json.providers,
      (provider) =>
        hasTexts(provider, ['name']) &&
        [provider.nodeKinds, provider.edgeKinds].every((kinds) =>
          isListOf(kinds, (kind) => hasTexts(kind, ['kind', 'label'])),
        ),
    )
  );
}

type Json = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasTexts(value: unknown, names: readonly string[]): value is Json {
  return (
    isRecord(value) && names.every((name) => typeof value[name] === 'string')
  );
}

function isListOf(value: unknown, fits: (item: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every(fits);
}
