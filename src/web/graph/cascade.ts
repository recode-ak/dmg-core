import { controlsOfStory, entries, entryOf } from './entries';
import { CONTROLS, EDGE, isCommand, isQuery, NODE } from './kinds';
import { touchMode } from './touch-mode';
import { uniqueBy } from './unique-by';
import type { WebGraph } from './web-graph';
import type { WebNode } from './web-graph.types';

export type LinkRole =
  | 'invokes'
  | 'touches'
  | 'emits'
  | 'triggers'
  | 'notifies'
  | 'calls'
  | 'opens'
  | 'fails'
  | 'performs';

export interface Link {
  readonly from: string;
  readonly to: string;
  readonly role: LinkRole;
  /** Бывает не всегда: общий экран, просмотр вместо изменения, одно из нескольких событий или вызванных действий, событие задания или с другой причиной. */
  readonly soft?: boolean;
}

/** Прямые последствия узла — один шаг вперёд. */
export function consequences(g: WebGraph, id: string): Link[] {
  const node = g.node(id);
  if (!node) return [];
  switch (node.kind) {
    case 'story':
      return controlsOfStory(g, id)
        .filter((control) => g.out(control.id, 'invokes').length > 0)
        .map((control) => ({
          from: id,
          to: control.id,
          role: 'opens',
          soft: entryOf(g, control).stories.some(
            (s) => s.story.id === id && s.shared,
          ),
        }));
    case 'screen':
    case 'plug':
    case 'notification':
      return g
        .children(id)
        .filter((control) => g.out(control.id, 'invokes').length > 0)
        .map((control) => ({ from: id, to: control.id, role: 'opens' }));
    case 'event':
      return [
        ...g
          .sources(id, EDGE.subscribes)
          .map((to): Link => ({ from: id, to: to.id, role: 'triggers' })),
        ...g.sources(id, EDGE.notifiedBy).map(
          (to): Link => ({
            from: id,
            to: to.id,
            role: to.kind === NODE.notification ? 'notifies' : 'triggers',
          }),
        ),
      ];
    default:
      if (CONTROLS.includes(node.kind)) {
        return g
          .targets(id, EDGE.invokes)
          .map((to) => ({ from: id, to: to.id, role: 'invokes' }));
      }
      if (isQuery(node)) return [];
      return [
        ...g.targets(id, EDGE.touches).map(
          (to): Link => ({
            from: id,
            to: to.id,
            role: 'touches',
            soft: touchMode(g, node, to.id) === 'scans',
          }),
        ),
        ...g.targets(id, EDGE.emits).map(
          (to, _, all): Link => ({
            from: id,
            to: to.id,
            role: 'emits',
            // Задание сообщает, только если нашло, что искало.
            soft: all.length > 1 || node.kind === NODE.job,
          }),
        ),
        ...g
          .targets(id, EDGE.calls)
          .filter(isCommand)
          .map(
            (to, _, all): Link => ({
              from: id,
              to: to.id,
              role: 'calls',
              // Объявлено, что действие может вызвать; что вызовет — не сказано.
              soft: all.length > 1,
            }),
          ),
      ];
  }
}

/** Что приводит к узлу — один шаг назад. */
export function causes(g: WebGraph, id: string): Link[] {
  const node = g.node(id);
  if (!node) return [];
  switch (node.kind) {
    case 'event':
      return g
        .sources(id, EDGE.emits)
        .map((from) => ({ from: from.id, to: id, role: 'emits' }));
    case 'eventReaction':
      return g
        .targets(id, EDGE.subscribes)
        .map((from) => ({ from: from.id, to: id, role: 'triggers' }));
    case 'notification':
    case 'chatReaction':
      return g.targets(id, EDGE.notifiedBy).map((from) => ({
        from: from.id,
        to: id,
        role: node.kind === NODE.notification ? 'notifies' : 'triggers',
      }));
    case 'useCase':
      return [
        ...entries(g, id).map(
          (entry): Link => ({
            from: entry.control.id,
            to: id,
            role: 'invokes',
          }),
        ),
        ...g.sources(id, EDGE.calls).map(
          (from): Link => ({
            from: from.id,
            to: id,
            role: 'calls',
            soft: g.targets(from.id, EDGE.calls).filter(isCommand).length > 1,
          }),
        ),
      ];
    default: {
      if (!CONTROLS.includes(node.kind)) return [];
      const entry = entryOf(g, node);
      if (entry.stories.length > 0)
        return entry.stories.map((s) => ({
          from: s.story.id,
          to: id,
          role: 'opens',
          soft: s.shared,
        }));
      return entry.host?.kind === NODE.notification
        ? [{ from: entry.host.id, to: id, role: 'opens' }]
        : [];
    }
  }
}

export interface Cascade {
  readonly root: string;
  /** Узел → номер волны; корень — 0, вызывающие — отрицательные. */
  readonly waves: ReadonlyMap<string, number>;
  readonly links: readonly Link[];
  /** Событие → операции вне цепочки, после которых оно тоже случается. */
  readonly otherCauses: ReadonlyMap<string, readonly WebNode[]>;
  /** Дальше есть ещё волны, но глубина их обрезала. */
  readonly truncated: boolean;
  readonly depth: number;
}

export interface CascadeOptions {
  readonly depth?: number;
  readonly back?: number;
}

export function cascade(
  g: WebGraph,
  root: string,
  { depth = 99, back = 2 }: CascadeOptions = {},
): Cascade {
  const waves = new Map<string, number>([[root, 0]]);
  const links: Link[] = [];
  let truncated = false;
  let front = [root];
  for (let wave = 1; front.length > 0; wave++) {
    const next: string[] = [];
    for (const id of front) {
      const steps = consequences(g, id);
      if (wave > depth) {
        truncated ||= steps.some((step) => !waves.has(step.to));
        continue;
      }
      for (const link of steps) {
        links.push(link);
        if (waves.has(link.to)) continue;
        waves.set(link.to, wave);
        next.push(link.to);
      }
    }
    front = next;
  }
  front = [root];
  for (let wave = -1; wave >= -back && front.length > 0; wave--) {
    const next: string[] = [];
    for (const id of front) {
      for (const link of causes(g, id)) {
        // Узел уже среди последствий — это круг, назад его не рисуем.
        if ((waves.get(link.from) ?? -1) >= 0) continue;
        links.push(link);
        if (waves.has(link.from)) continue;
        waves.set(link.from, wave);
        next.push(link.from);
      }
    }
    front = next;
  }
  const otherCauses = new Map<string, WebNode[]>();
  for (const [id, wave] of waves) {
    if (wave <= 0 || g.node(id)?.kind !== NODE.event) continue;
    const others = g
      .sources(id, EDGE.emits)
      .filter((op) => (waves.get(op.id) ?? -1) < 0);
    if (others.length > 0) otherCauses.set(id, others);
  }
  return {
    root,
    waves,
    // Подписчик общего события может отвечать на другую причину.
    links: uniqueBy(links, (l) => `${l.from}>${l.to}`).map((l) =>
      otherCauses.has(l.from) ? { ...l, soft: true } : l,
    ),
    otherCauses,
    truncated,
    depth,
  };
}
