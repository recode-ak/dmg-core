import { type Audience, audiences } from '../graph/audiences';
import { type Cascade, cascade, type Link } from '../graph/cascade';
import { entries } from '../graph/entries';
import { isCommand } from '../graph/kinds';
import { placesOf } from '../graph/process-model';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import { layered, spread } from '../scene/layout';
import type { Band, Brief, SceneEdge, SceneNode } from '../scene/scene.types';
import type { Lens, LensContext } from './lens.types';
import {
  card,
  EMPTY,
  gist,
  hintOf,
  item,
  list,
  put,
  section,
} from './lens-kit';
import { storyScreens } from './story-screens';
import { count, lookOf } from './words';

const LIMIT = 42;

/** Каскад, который помещается на один рисунок. */
export function drawnCascade(
  g: WebGraph,
  root: WebNode,
  dev: boolean,
): Cascade {
  // Продакту хватает кнопки с названием экрана; разработчику видны и сторис за ней.
  const back = dev || root.kind !== 'useCase' ? 2 : 1;
  let result = cascade(g, root.id, { back });
  for (let depth = 6; depth >= 3 && result.waves.size > LIMIT; depth--)
    result = cascade(g, root.id, { depth, back });
  return result;
}

export const cascadeLens: Lens = {
  id: 'cascade',
  tab: 'Что будет, если…',
  question: 'Что будет, если:',
  subjects(g) {
    const ops = g.ofKind('useCase').filter(isCommand);
    const byPerson = (op: WebNode): boolean => lookOf(g, op).role === 'person';
    return [
      ...g.ofKind('module').map((m) => ({
        title: m.label,
        nodes: ops.filter((op) => op.parent === m.id && byPerson(op)),
      })),
      { title: 'Сценарии целиком', nodes: g.ofKind('story') },
      { title: 'Программа по расписанию', nodes: g.ofKind('job') },
      { title: 'События', nodes: g.ofKind('event') },
      {
        title: 'Программа откликается сама',
        nodes: [
          ...g.ofKind('eventReaction', 'chatReaction'),
          ...ops.filter((op) => !byPerson(op)),
        ],
      },
    ].filter((x) => x.nodes.length > 0);
  },
  weight: (g, n) =>
    n.kind === 'useCase'
      ? cascade(g, n.id, { back: 0 }).waves.size +
        (entries(g, n.id).some((e) => e.via !== 'signal') ? 1000 : 0)
      : 0,
  jump(g, node) {
    if (node.kind === 'story')
      return { id: node.id, text: 'Что будет, если его пройти' };
    if (isCommand(node))
      return { id: node.id, text: 'Что будет, если это сделать' };
    if (['job', 'event', 'eventReaction', 'chatReaction'].includes(node.kind))
      return { id: node.id, text: 'Что будет, когда это случится' };
    const operation = g.out(node.id, 'invokes')[0];
    if (operation) return { id: operation.to, text: 'Что будет, если нажать' };
    const reason =
      node.kind === 'notification'
        ? g.targets(node.id, 'notifiedBy')[0]
        : undefined;
    return reason && { id: reason.id, text: 'Что ещё будет по этому поводу' };
  },
  build(ctx, id) {
    const { g } = ctx;
    const root = g.node(id);
    if (!root) return EMPTY;
    const people = audiences(g);
    const result = drawnCascade(g, root, ctx.dev);
    const waves = new Map(result.waves);
    const links: Link[] = [...result.links];
    if (root.kind === 'story' && links.length === 0)
      return storyScreens(ctx, root);
    if (ctx.dev) {
      for (const error of g.targets(id, 'failsWith')) {
        if (waves.has(error.id)) continue;
        waves.set(error.id, 1);
        links.push({ from: id, to: error.id, role: 'fails' });
      }
    }
    const nodes = [...waves].flatMap(([key, wave]) => {
      const node = g.node(key);
      return node
        ? [
            card(ctx, node, {
              w: node.kind === 'event' ? 146 : 160,
              sub: hintOf(g, node, people),
              main: key === id,
              wave,
            }),
          ]
        : [];
    });
    const laneOf = (n: SceneNode): 'top' | 'mid' | 'low' =>
      n.key === id
        ? 'mid'
        : n.role === 'message'
          ? 'top'
          : n.role === 'data'
            ? 'low'
            : 'mid';
    const mid = nodes.filter((n) => laneOf(n) === 'mid');
    const { at, columns } = layered(
      mid.map((n) => ({ ...n, rank: n.wave ?? 0 })),
      links,
      { gapX: 40, gapY: 14 },
    );
    put(mid, at);
    const xOf = (n: SceneNode): number => {
      const froms = links
        .filter((l) => l.to === n.key)
        .flatMap((l) => at.get(l.from) ?? []);
      return froms.length > 0
        ? froms.reduce((sum, p) => sum + p.x, 0) / froms.length
        : 0;
    };
    const midTop = Math.min(...mid.map((n) => n.y - n.h / 2));
    const midLow = Math.max(...mid.map((n) => n.y + n.h / 2));
    const last = [...columns.values()].at(-1);
    const span = {
      left: 0 - 12,
      right: Math.max((last?.x ?? 0) + (last?.w ?? 0) / 2, 700) + 12,
    };
    const pack = (lane: SceneNode[], edge: number, dir: 1 | -1): number => {
      if (lane.length === 0) return edge;
      const perRow = Math.max(
        1,
        Math.floor((span.right - span.left - 150) / 176),
      );
      const sorted = [...lane].sort((a, b) => xOf(a) - xOf(b));
      let y = edge + dir * 50;
      for (let i = 0; i < sorted.length; i += perRow) {
        const row = sorted.slice(i, i + perRow);
        const h = Math.max(...row.map((n) => n.h));
        const xs = spread(
          row.map((n) => ({ size: n.w, want: xOf(n) + 70 })),
          14,
        );
        const over = Math.max(0, (xs.at(-1) ?? 0) + 86 - span.right);
        for (const [j, n] of row.entries()) {
          n.x = (xs[j] ?? 0) - over;
          n.y = y + (dir * h) / 2;
        }
        y += dir * (h + 12);
      }
      return y;
    };
    const top = nodes.filter((n) => laneOf(n) === 'top');
    const low = nodes.filter((n) => laneOf(n) === 'low');
    const topEnd = pack(top, midTop, -1);
    const lowEnd = pack(low, midLow, 1);
    const wide = { x: span.left, w: span.right - span.left };
    const bands: Band[] = [
      ...(top.length > 0
        ? [
            {
              key: 'lane:top',
              ...wide,
              y: topEnd - 24,
              h: midTop - 28 - topEnd + 24,
              title: 'Кому что может прийти',
              role: 'message' as const,
              ...(links.some(
                (l) =>
                  l.role === 'notifies' &&
                  links.some(
                    (m) =>
                      m !== l && m.role === 'notifies' && m.from === l.from,
                  ),
              )
                ? { note: 'не обязательно всё сразу: условий граф не хранит' }
                : {}),
              kind: 'lane' as const,
            },
          ]
        : []),
      ...(low.length > 0
        ? [
            {
              key: 'lane:low',
              ...wide,
              y: midLow + 28,
              h: lowEnd - midLow - 28 + 24,
              title: 'Что изменится',
              role: 'data' as const,
              kind: 'lane' as const,
            },
          ]
        : []),
    ];
    const roleOf = new Map(nodes.map((n) => [n.key, n.role]));
    const vertical = new Set([...top, ...low].map((n) => n.key));
    const edges = links
      .filter((l) => roleOf.has(l.from) && roleOf.has(l.to))
      .map(
        (l): SceneEdge => ({
          key: `${l.from}>${l.to}`,
          from: l.from,
          to: l.to,
          role: roleOf.get(vertical.has(l.to) ? l.to : l.from) ?? 'plain',
          style: vertical.has(l.to) ? 'drop' : 'side',
          arrow: true,
          ...(l.soft ? { soft: true } : {}),
          wave: Math.max(waves.get(l.to) ?? 0, (waves.get(l.from) ?? 0) + 1),
        }),
      );
    return {
      scene: { nodes, edges, bands, trace: 'path', waves: true },
      brief: cascadeBrief(ctx, root, waves, links, result.truncated, people),
    };
  },
};

function cascadeBrief(
  ctx: LensContext,
  root: WebNode,
  waves: ReadonlyMap<string, number>,
  links: readonly Link[],
  truncated: boolean,
  people: readonly Audience[],
): Brief {
  const { g } = ctx;
  const ahead = [...waves]
    .filter(([, w]) => w > 0)
    .flatMap(([id]) => g.node(id) ?? []);
  const soft = new Set(
    links.filter((l) => l.soft && l.role === 'touches').map((l) => l.to),
  );
  const hard = new Set(
    links.filter((l) => !l.soft && l.role === 'touches').map((l) => l.to),
  );
  const data = ahead.filter((n) => n.kind === 'aggregate');
  const messages = ahead.filter((n) => n.kind === 'notification');
  const auto = ahead.filter((n) =>
    ['eventReaction', 'chatReaction'].includes(n.kind),
  );
  const events = [root, ...ahead].filter((n) => n.kind === 'event');
  // «Сразу» — самим действием человека или корнем; «следом» — через отклик программы.
  const direct = (n: WebNode): boolean =>
    links.some(
      (l) =>
        l.to === n.id &&
        l.role === 'touches' &&
        (l.from === root.id ||
          links.some(
            (m) =>
              m.to === l.from &&
              m.role === 'invokes' &&
              (waves.get(m.from) ?? -1) > 0,
          )),
    );
  const crowd = events.find(
    (e) =>
      g.sources(e.id, 'notifiedBy').filter((n) => n.kind === 'notification')
        .length > 1,
  );
  const alien = events.filter(
    (e) =>
      g
        .sources(e.id, 'emits')
        .some((s) => !waves.has(s.id) || (waves.get(s.id) ?? 0) < 0) &&
      g.sources(e.id, 'emits').length > 1,
  );
  const back = root.kind === 'useCase' ? entries(g, root.id) : [];
  const places =
    root.kind === 'useCase' ||
    root.kind === 'job' ||
    root.kind === 'eventReaction'
      ? placesOf(g, root.id)
      : [];
  const parts = [
    data.length > 0
      ? `изменится ${count(data.length, 'вид данных', 'вида данных', 'видов данных')}`
      : '',
    messages.length > 0
      ? `может прийти ${count(messages.length, 'сообщение', 'сообщения', 'сообщений')}`
      : '',
    auto.length > 0
      ? `программа откликнется ${count(auto.length, 'действием', 'действиями', 'действиями')}`
      : '',
  ].filter(Boolean);
  return {
    lead: `${parts.length > 0 ? `${parts.join(', ')}.`.replace(/^./, (c) => c.toUpperCase()) : 'Последствий в графе нет.'}${truncated ? ' Показано только начало: последствий слишком много для одного рисунка.' : ''}`,
    sections: [
      ...section(
        'Что изменится',
        data.map((n) =>
          item(
            n,
            soft.has(n.id) && !hard.has(n.id)
              ? 'просматривается; меняется ли — граф не говорит'
              : direct(n)
                ? 'сразу'
                : 'следом',
          ),
        ),
        'data',
      ),
      ...section(
        'Кому что может прийти',
        messages.map((n) => item(n, gist(n.description))),
        'message',
        crowd
          ? `По событию «${crowd.label}» описано несколько сообщений. Уйдут не обязательно все: условие граф не хранит, оно видно из описаний.`
          : undefined,
      ),
      ...section(
        'Программа сделает сама',
        auto.map((n) => item(n)),
        'program',
      ),
      ...section(
        'Откуда это запускают',
        back.map((e) => ({
          key: e.control.id,
          text: e.control.label,
          note: [
            hintOf(g, e.control, people) ?? 'сигнал из чата',
            ...e.stories.map((s) => `сценарий «${s.story.label}»`),
          ].join(', '),
        })),
        'person',
      ),
      ...section(
        'Где это в пути людей',
        places.map((p) => ({
          key: p.stage.id,
          text: p.stage.label,
          note: p.process.label,
        })),
      ),
      ...(ctx.dev
        ? section(
            'Чем может отказать',
            g
              .targets(root.id, 'failsWith')
              .map((n) => item(n, n.id.split('/').at(-1))),
            'fault',
          )
        : []),
    ],
    caveats: [
      ...alien
        .slice(0, 2)
        .map(
          (e) =>
            `Событие «${e.label}» публикуют и другие: ${list(g.sources(e.id, 'emits').filter((s) => (waves.get(s.id) ?? -1) < 0))}. Часть последствий может относиться к ним.`,
        ),
      ...(auto.length > 0
        ? [
            'Волны показывают, что из чего следует, а не время. Каждый отклик возможен: проверит ли программа ещё что-то, граф не говорит.',
          ]
        : []),
      ...(truncated
        ? [
            'Продолжение — у каждой операции: нажми на неё и выбери «Что будет, если это сделать».',
          ]
        : []),
    ],
  };
}
