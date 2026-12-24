import type { Cascade, Link } from './cascade';
import { EDGE, isCommand, NODE } from './kinds';
import { touchMode } from './touch-mode';
import { uniqueBy } from './unique-by';
import type { WebGraph } from './web-graph';
import type { WebNode } from './web-graph.types';

/** Данные, до которых дошла цепочка. */
export interface Change {
  readonly node: WebNode;
  /** `false` — операция их просматривает или работает с ними: меняет ли, не известно. */
  readonly sure: boolean;
  /** Самим действием, а не откликом на событие. */
  readonly now: boolean;
  /** События этих данных, о которых сообщает само действие: что именно изменилось. */
  readonly news: readonly WebNode[];
}

/** Часть цепочки: до ответа человека или после него. */
export interface Effects {
  readonly data: readonly Change[];
  readonly events: readonly WebNode[];
  readonly messages: readonly WebNode[];
  /** Что программа делает сама: отклики на события и операции, которые вызвала. */
  readonly program: readonly WebNode[];
  /** Операции, которые человек запускает кнопкой сценария. */
  readonly acts: readonly WebNode[];
  readonly keys: ReadonlySet<string>;
}

export interface Outcome extends Effects {
  /** Операции, которые человек может запустить кнопкой в пришедшем сообщении. */
  readonly answers: readonly WebNode[];
  /** Что последует, только если он ответит. */
  readonly afterAnswer: Effects;
}

/**
 * Последствия цепочки по видам. Рисунок, панель и показ считают их отсюда,
 * поэтому числа в них одни. Кнопка в сообщении — уже решение человека: всё, что
 * за ней, стоит отдельно.
 */
export function outcomeOf(
  g: WebGraph,
  { root, links, waves }: Pick<Cascade, 'root' | 'links' | 'waves'>,
): Outcome {
  const ahead = links.filter((l) => (waves.get(l.to) ?? -1) > 0);
  const own = walk(root, ahead, (l) => !isAnswer(g, l) || l.from === root);
  const near = walk(
    root,
    ahead,
    (l) => own.has(l.to) && !['emits', 'triggers', 'notifies'].includes(l.role),
  );
  const rest = new Set(
    [...waves].filter(([id, w]) => w > 0 && !own.has(id)).map(([id]) => id),
  );
  const buttons = ahead.filter((l) => isAnswer(g, l)).map((l) => l.to);
  const answers = ahead
    .filter((l) => l.role === 'invokes' && buttons.includes(l.from))
    .flatMap((l) => g.node(l.to) ?? []);
  return {
    ...effects(
      g,
      root,
      ahead,
      new Set([...own].filter((id) => id !== root)),
      near,
    ),
    answers: uniqueBy(answers, (n) => n.id),
    afterAnswer: effects(g, root, ahead, rest, new Set()),
  };
}

/** Операции, которые запускает человек, а не программа: к ним ведёт кнопка. */
function pressedIn(links: readonly Link[]): ReadonlySet<string> {
  return new Set(links.filter((l) => l.role === 'invokes').map((l) => l.to));
}

/** Делает ли это в цепочке программа: отклик либо вызванная операция. */
export function isProgramAct(
  { root, links }: Pick<Cascade, 'root' | 'links'>,
  node: WebNode,
): boolean {
  if (node.kind === NODE.eventReaction || node.kind === NODE.chatReaction)
    return true;
  return isCommand(node) && node.id !== root && !pressedIn(links).has(node.id);
}

function isAnswer(g: WebGraph, link: Link): boolean {
  return link.role === 'opens' && g.node(link.from)?.kind === NODE.notification;
}

/** Узлы, до которых от корня ведут подходящие связи; корень — среди них. */
function walk(
  root: string,
  links: readonly Link[],
  fits: (link: Link) => boolean,
): Set<string> {
  const seen = new Set([root]);
  for (const at of seen)
    for (const link of links)
      if (link.from === at && fits(link)) seen.add(link.to);
  return seen;
}

function effects(
  g: WebGraph,
  root: string,
  links: readonly Link[],
  keys: ReadonlySet<string>,
  near: ReadonlySet<string>,
): Effects {
  const nodes = [...keys].flatMap((id) => g.node(id) ?? []);
  const of = (kind: string): WebNode[] => nodes.filter((n) => n.kind === kind);
  const own = nodes.filter((n) => isProgramAct({ root, links }, n));
  return {
    data: of('aggregate').map((node) => changeOf(g, links, keys, near, node)),
    events: of('event'),
    messages: of('notification'),
    program: own,
    acts: nodes.filter(
      (n) => isCommand(n) && near.has(n.id) && !own.includes(n),
    ),
    keys,
  };
}

function changeOf(
  g: WebGraph,
  links: readonly Link[],
  keys: ReadonlySet<string>,
  near: ReadonlySet<string>,
  node: WebNode,
): Change {
  const by = links
    .filter(
      (l) =>
        l.role === 'touches' &&
        l.to === node.id &&
        (keys.has(l.from) || near.has(l.from)),
    )
    .flatMap((l) => g.node(l.from) ?? []);
  const first = by.filter((op) => near.has(op.id));
  return {
    node,
    sure: by.some((op) => touchMode(g, op, node.id) === 'changes'),
    now: first.length > 0,
    news: uniqueBy(
      first
        .flatMap((op) => g.targets(op.id, EDGE.emits))
        .filter((event) => event.parent === node.id),
      (event) => event.id,
    ),
  };
}
