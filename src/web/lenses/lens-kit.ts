import { type Audience, audienceOf } from '../graph/audiences';
import { NODE } from '../graph/kinds';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import type { Placed } from '../scene/layout';
import type {
  BriefItem,
  BriefSection,
  Role,
  SceneNode,
} from '../scene/scene.types';
import { heightFor } from '../scene/text';
import type { LensContext, View } from './lens.types';
import { lookOf, scheduleWords } from './words';

export function label(g: WebGraph, id: string): string {
  return g.node(id)?.label ?? id;
}
export function shortId(id: string): string {
  return id.split('/').slice(1).join('/') || id;
}
export function item(node: WebNode, note?: string): BriefItem {
  return { key: node.id, text: node.label, ...(note ? { note } : {}) };
}
export function section(
  title: string,
  items: readonly BriefItem[],
  role?: Role,
  hint?: string,
): BriefSection[] {
  return items.length > 0
    ? [{ title, items, ...(role ? { role } : {}), ...(hint ? { hint } : {}) }]
    : [];
}
/** Начало описания — до первого двоеточия, точки с запятой или конца предложения. */
export function gist(text: string): string {
  const head = text.replaceAll('`', '').split(/[:;](?=\s)|\.(?=\s|$)/)[0] ?? '';
  return head.length > 150 ? `${head.slice(0, 147).trimEnd()}…` : head;
}
/** «А», «Б» и ещё 3; один лишний называется, а не считается. */
export function list(nodes: readonly WebNode[], limit = 3): string {
  const max = nodes.length === limit + 1 ? limit + 1 : limit;
  const names = nodes
    .slice(0, max)
    .map((n) => `«${n.label}»`)
    .join(', ');
  return nodes.length > max ? `${names} и ещё ${nodes.length - max}` : names;
}

export interface CardOptions {
  readonly w?: number;
  readonly key?: string;
  readonly sub?: string | undefined;
  readonly main?: boolean;
  readonly loose?: boolean;
  readonly pale?: boolean;
  readonly dense?: boolean;
  readonly wave?: number;
}

export function card(
  ctx: LensContext,
  node: WebNode,
  {
    w = 172,
    key = node.id,
    sub,
    main,
    loose,
    pale,
    dense,
    wave,
  }: CardOptions = {},
): SceneNode {
  const look = lookOf(ctx.g, node);
  const note = ctx.dev ? `${node.kind} · ${node.id.split('/').at(-1)}` : sub;
  const base = {
    key,
    id: node.id,
    x: 0,
    y: 0,
    w: main ? Math.max(w, 196) : w,
    shape: 'card' as const,
    role: look.role,
    glyph: look.glyph,
    title: node.label,
    ...(note ? { sub: note } : {}),
    ...(main ? { main } : {}),
    ...(loose ? { loose } : {}),
    ...(pale ? { pale } : {}),
    ...(dense ? { dense } : {}),
    ...(wave === undefined ? {} : { wave }),
  };
  return {
    ...base,
    h: heightFor(base, ctx.measure, main ? 54 : dense ? 26 : 38),
  };
}

export function put(
  nodes: readonly SceneNode[],
  at: ReadonlyMap<string, Placed>,
): void {
  for (const node of nodes) Object.assign(node, at.get(node.key) ?? {});
}

/** Подпись под узлом каскада: где кнопка, кому сообщение, как часто. */
export function hintOf(
  g: WebGraph,
  node: WebNode,
  people: readonly Audience[],
): string | undefined {
  switch (node.kind) {
    case NODE.action:
      return `экран «${label(g, node.parent ?? '')}»`;
    case NODE.variant:
      return `дело «${label(g, node.parent ?? '')}»`;
    case NODE.notificationAction:
      return `сообщение «${label(g, node.parent ?? '')}»`;
    case NODE.notification:
      return `кому: ${audienceOf(people, node.id).toLowerCase()}`;
    case NODE.chatSignal:
      return 'в мессенджере, без кнопки';
    case NODE.job:
      return scheduleWords(node);
    default:
      return undefined;
  }
}

/** Ответ на `id`, которого в графе нет. */
export const EMPTY: View = {
  scene: { nodes: [], edges: [], bands: [], trace: 'near' },
  brief: { lead: 'Такого узла в графе нет.', sections: [], caveats: [] },
};
