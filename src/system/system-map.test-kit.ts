import type { WebDocument, WebNode } from '../web/graph/web-graph.types';
import { parseServerManifest, type ServerManifest } from './server-manifest';

/** Узел: вид, id и свойства; подпись — последняя часть id. */
export function node(
  kind: string,
  id: string,
  props: WebNode['props'] = {},
  label = id.split('/').at(-1) ?? id,
): WebNode {
  const parent = id.includes('/')
    ? id.slice(0, id.lastIndexOf('/'))
    : undefined;
  return {
    id,
    kind,
    label,
    description: `Про ${label}`,
    ...(parent ? { parent } : {}),
    props,
  };
}

/** Модуль со своими операциями: `q:` — запрос, `e:` — событие. */
export function module(
  app: string,
  name: string,
  parts: readonly string[] = [],
  props: WebNode['props'] = {},
  label = name,
): WebNode[] {
  const id = `${app}/${name}`;
  return [
    node('module', id, { external: false, ...props }, label),
    ...parts.map((part) => {
      if (part.startsWith('e:')) return node('event', `${id}/${part.slice(2)}`);
      const query = part.startsWith('q:');
      const op = query ? part.slice(2) : part;
      return node('useCase', `${id}/${op}`, {
        type: query ? 'query' : 'command',
      });
    }),
  ];
}

/** Связь: `[откуда, вид, куда]`. */
export type Link = readonly [string, string, string];

export function graph(
  app: string,
  label: string,
  nodes: readonly WebNode[],
  links: readonly Link[] = [],
): WebDocument {
  return {
    app: { name: app, version: '1.0.0' },
    providers: [],
    nodes: [node('app', app, {}, label), ...nodes],
    edges: links.map(([from, kind, to]) => ({ from, kind, to })),
  };
}

export function manifest(
  instances: Record<string, unknown>,
  external: Record<string, string> = {},
): ServerManifest {
  const read = parseServerManifest({ name: 'demo', instances, external });
  if (!read.ok) throw new Error(read.errors.join('\n'));
  return read.value;
}
