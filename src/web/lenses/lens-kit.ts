import {
  type Audience,
  audienceOf,
  NO_AUDIENCE,
  PLACE_AUDIENCE,
} from '../graph/audiences';
import type { Entry } from '../graph/entries';
import { NODE } from '../graph/kinds';
import { NO_RULE, namedRoles, ruleOf } from '../graph/permissions';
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
/** Текст не длиннее `room`: обрывается на конце фразы, а не посреди неё. */
export function clipped(text: string, room: number): string {
  if (text.length <= room) return text;
  const head = text.slice(0, room + 1);
  const last = (end: RegExp): number | undefined =>
    [...head.matchAll(end)].at(-1)?.index;
  // Запятая перед «кто», «что», «который» фразу не кончает.
  const end =
    last(/[;:](?=\s)|\s\(/g) ??
    last(/,(?=\s(?!кто|что|котор|чь|как|где|куда))/g) ??
    head.lastIndexOf(' ');
  // Скобка без пары хуже короткой фразы.
  const said = head.slice(0, end > 0 ? end : room).trimEnd();
  const open = said.lastIndexOf('(');
  return open > said.lastIndexOf(')') ? said.slice(0, open).trimEnd() : said;
}
/** Начало описания — до первого двоеточия, точки с запятой или конца предложения. */
export function gist(text: string): string {
  const head = text.replaceAll('`', '').split(/[:;](?=\s)|\.(?=\s|$)/)[0] ?? '';
  return clipped(head, 150);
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

/** Первые `limit` ролей: «ментор потока или организатор», «автор и модератор», «любой, кто вошёл». */
export function whoWords(operation: WebNode, limit = 2): string {
  const roles = namedRoles(operation).map(lowerFirst);
  const rule = ruleOf(operation);
  if (roles.length === 0) {
    const open = rule?.roles.find((r) => r !== NO_RULE);
    return open ? lowerFirst(open) : '';
  }
  const shown = roles.slice(0, limit);
  if (roles.length > limit) shown.push(`ещё ${roles.length - limit}`);
  // Правило смешанное: союз обещал бы то, чего в нём нет.
  const joint = { one: '', any: ' или ', all: ' и ', mixed: ', ' };
  const last = shown.pop() ?? '';
  return [shown.join(', '), last]
    .filter(Boolean)
    .join(joint[rule?.mode ?? 'one']);
}
/** Аббревиатуру в начале не трогаем. */
function lowerFirst(text: string): string {
  return /^.[А-ЯЁA-Z]/.test(text)
    ? text
    : text.charAt(0).toLowerCase() + text.slice(1);
}

/** «кнопка «…» и ещё 2» — где человек это нажимает. */
export function buttonWords(found: readonly Entry[]): string {
  if (found.length > 0 && found.every((e) => e.via === 'signal'))
    return 'поступок в мессенджере';
  const [first, ...rest] = [...new Set(found.map((e) => e.control.label))];
  if (!first) return '';
  return `кнопка «${first}»${rest.length > 0 ? ` и ещё ${rest.length}` : ''}`;
}

/** Повод, который повторяет название, не повод: «Скоро закроется — когда: скоро закроется». */
export function reasonWords(
  title: string,
  causes: readonly WebNode[],
): string | undefined {
  const plain = (text: string): string =>
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  return causes.some((c) => plain(c.label) !== plain(title))
    ? `когда: ${causes.map((c) => c.label).join(', ')}`
    : undefined;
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
      return `в «${label(g, node.parent ?? '')}»`;
    case NODE.notificationAction:
      return `сообщение «${label(g, node.parent ?? '')}»`;
    case NODE.notification:
      return toWhom(audienceOf(people, node.id));
    case NODE.chatSignal:
      return 'в мессенджере, без кнопки';
    case NODE.job:
      return scheduleWords(node);
    default:
      return undefined;
  }
}

/** «кому: студенту», но «в общий чат». */
function toWhom(who: string): string {
  const words = who.toLowerCase();
  return who === PLACE_AUDIENCE || who === NO_AUDIENCE
    ? words
    : `кому: ${words}`;
}

/** Ответ на `id`, которого в графе нет. */
export const EMPTY: View = {
  scene: { nodes: [], edges: [], bands: [], trace: 'near' },
  brief: { lead: 'Ничего такого здесь нет.', sections: [], caveats: [] },
};
