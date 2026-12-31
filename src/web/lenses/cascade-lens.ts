import { type Audience, audiences } from '../graph/audiences';
import { type Cascade, cascade, type Link } from '../graph/cascade';
import {
  type Change,
  type Effects,
  isProgramAct,
  type Outcome,
  outcomeOf,
} from '../graph/effects';
import { entries } from '../graph/entries';
import { EDGE, isCommand, NODE } from '../graph/kinds';
import { placesOf } from '../graph/process-model';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import { type Layered, spread } from '../scene/layout';
import { passages } from '../scene/passages';
import type {
  Band,
  Brief,
  Point,
  SceneEdge,
  SceneNode,
} from '../scene/scene.types';
import { TRUNK_STEP, trunks } from '../scene/trunks';
import type { Lens, LensContext } from './lens.types';
import {
  card,
  EMPTY,
  gist,
  hintOf,
  item,
  label,
  list,
  put,
  section,
} from './lens-kit';
import { storyScreens } from './story-screens';
import { count, lookOf } from './words';

const LIMIT = 42;

export interface DrawnCascade extends Cascade {
  /** Сколько последствий нарисовано и сколько их всего. */
  readonly drawn: number;
  readonly total: number;
}

/** Каскад, который помещается на один рисунок. */
export function drawnCascade(
  g: WebGraph,
  root: WebNode,
  dev: boolean,
): DrawnCascade {
  // Продакту хватает кнопки с названием экрана; разработчику видны и сторис за ней.
  const back = dev || root.kind !== NODE.useCase ? 2 : 1;
  let result = cascade(g, root.id, { back });
  const total = aheadOf(result);
  for (let depth = 6; depth >= 3 && result.waves.size > LIMIT; depth--)
    result = cascade(g, root.id, { depth, back });
  return { ...result, drawn: aheadOf(result), total };
}

function aheadOf({ waves }: Cascade): number {
  return [...waves.values()].filter((wave) => wave > 0).length;
}

/** «Показано 39 последствий из 83»; показаны все — пусто. */
export function partWords({ drawn, total }: DrawnCascade): string {
  return drawn < total
    ? `Показано начало: ${count(drawn, 'последствие', 'последствия', 'последствий')} из ${total}.`
    : '';
}

/** Главные числа цепочки: одни и те же на панели и в показе. */
export function totals({ data, events, messages, program }: Effects): {
  readonly changed: string;
  readonly maybe: string;
  readonly events: string;
  readonly messages: string;
  readonly program: string;
} {
  const say = (n: number, one: string, few: string, many: string): string =>
    n > 0 ? count(n, one, few, many) : '';
  const kinds = ['вид данных', 'вида данных', 'видов данных'] as const;
  return {
    changed: say(data.filter((d) => d.sure).length, ...kinds),
    maybe: say(data.filter((d) => !d.sure).length, ...kinds),
    events: say(events.length, 'событие', 'события', 'событий'),
    messages: say(messages.length, 'сообщение', 'сообщения', 'сообщений'),
    program: say(program.length, 'действие', 'действия', 'действий'),
  };
}

/** Последствия частями: «3 вида данных», «ещё 1 — возможно», «8 действий программы». */
export function effectWords(effects: Effects): string[] {
  const { changed, maybe, events, messages, program } = totals(effects);
  return [
    changed,
    maybe && (changed ? `ещё ${maybe} — возможно` : `${maybe} — возможно`),
    events,
    program && `${program} программы`,
    messages,
  ].filter(Boolean);
}

/** Что из нарисованного будет, только если человек ответит кнопкой в сообщении. */
export function afterWords({ answers, afterAnswer }: Outcome): string {
  const said = effectWords(afterAnswer);
  return answers.length > 0 && said.length > 0
    ? `Если человек ответит на сообщение, добавится: ${said.join(', ')}.`
    : '';
}

/** С чего ещё начинается цепочка, кроме операций и сценариев. */
const WATCHED: readonly string[] = [
  NODE.job,
  NODE.event,
  NODE.eventReaction,
  NODE.chatReaction,
];
/** Кто что-то делает сам. */
const DOERS: readonly string[] = [NODE.useCase, NODE.job, NODE.eventReaction];

export const cascadeLens: Lens = {
  id: 'cascade',
  tab: 'Что будет, если…',
  question: 'Что будет, если:',
  subjects(g) {
    const ops = g.ofKind(NODE.useCase).filter(isCommand);
    const byPerson = (op: WebNode): boolean => lookOf(g, op).role === 'person';
    return [
      ...g.ofKind(NODE.module).map((m) => ({
        title: m.label,
        nodes: ops.filter((op) => op.parent === m.id && byPerson(op)),
      })),
      { title: 'Сценарии целиком', nodes: g.ofKind(NODE.story) },
      { title: 'Программа по расписанию', nodes: g.ofKind(NODE.job) },
      { title: 'События', nodes: g.ofKind(NODE.event) },
      {
        title: 'Программа откликается сама',
        nodes: [
          ...g.ofKind(NODE.eventReaction, NODE.chatReaction),
          ...ops.filter((op) => !byPerson(op)),
        ],
      },
    ].filter((x) => x.nodes.length > 0);
  },
  weight: (g, n) =>
    n.kind === NODE.useCase
      ? cascade(g, n.id, { back: 0 }).waves.size +
        (entries(g, n.id).some((e) => e.via !== 'signal') ? 1000 : 0)
      : 0,
  jump(g, node) {
    if (node.kind === NODE.story)
      return { id: node.id, text: 'Что будет, если его пройти' };
    if (isCommand(node))
      return { id: node.id, text: 'Что будет, если это сделать' };
    if (WATCHED.includes(node.kind))
      return { id: node.id, text: 'Что будет, когда это случится' };
    const operation = g.out(node.id, 'invokes')[0];
    if (operation) return { id: operation.to, text: 'Что будет, если нажать' };
    const reason =
      node.kind === NODE.notification
        ? g.targets(node.id, EDGE.notifiedBy)[0]
        : undefined;
    return reason && { id: reason.id, text: 'Что ещё будет по этому поводу' };
  },
  build(ctx, id) {
    const { g } = ctx;
    const root = g.node(id);
    if (!root) return EMPTY;
    const people = audiences(g);
    const result = drawnCascade(g, root, ctx.dev);
    const outcome = outcomeOf(g, result);
    const waves = new Map(result.waves);
    const links: Link[] = [...result.links];
    if (root.kind === NODE.story && links.length === 0)
      return storyScreens(ctx, root);
    if (ctx.dev) {
      for (const error of g.targets(id, EDGE.failsWith)) {
        if (waves.has(error.id)) continue;
        waves.set(error.id, 1);
        links.push({ from: id, to: error.id, role: 'fails' });
      }
    }
    // Длинная цепочка — карточками уже: иначе её край уходит с экрана ноутбука.
    const slim = Math.max(...waves.values()) - Math.min(...waves.values()) > 5;
    const wide = slim ? 152 : 160;
    const nodes = [...waves].flatMap(([key, wave]) => {
      const node = g.node(key);
      if (!node) return [];
      const box = card(ctx, node, {
        w: node.kind === NODE.event ? wide - 14 : wide,
        sub: result.otherCauses.has(key)
          ? 'случается и по другой причине'
          : hintOf(g, node, people),
        main: key === id,
        wave,
      });
      // Цвет — кто делает здесь: вызванную операцию запускает программа.
      const byProgram = wave > 0 && isProgramAct(result, node);
      return [byProgram ? { ...box, role: 'program' as const } : box];
    });
    const laneOf = (n: SceneNode): 'top' | 'mid' | 'low' =>
      n.key === id || (n.wave ?? 0) < 0
        ? 'mid'
        : n.role === 'message'
          ? 'top'
          : n.role === 'data'
            ? 'low'
            : 'mid';
    const mid = nodes.filter((n) => laneOf(n) === 'mid');
    const top = nodes.filter((n) => laneOf(n) === 'top');
    const low = nodes.filter((n) => laneOf(n) === 'low');
    const upright = new Set([...top, ...low].map((n) => n.key));
    const trunksOf = (lane: readonly SceneNode[]): number =>
      new Set(
        links
          .filter((l) => lane.some((n) => n.key === l.to))
          .map((l) => l.from),
      ).size;
    const ranked = mid.map((n) => ({ ...n, rank: n.wave ?? 0 }));
    // Стволы к полосам идут между колонками: промежуток — под самый занятый.
    const crowd = Math.max(
      0,
      ...[...Map.groupBy(ranked, (n) => n.rank).values()].map(
        (column) =>
          column.filter((n) =>
            links.some((l) => l.from === n.key && upright.has(l.to)),
          ).length,
      ),
    );
    const { at, columns, via } = passages(
      ranked,
      links.filter((l) => !upright.has(l.to) && !upright.has(l.from)),
      {
        gapX: (slim ? 26 : 40) + Math.max(0, crowd - 2) * TRUNK_STEP,
        gapY: 14,
      },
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
      right: Math.max((last?.x ?? 0) + (last?.w ?? 0) / 2, 700) + 40,
    };
    const pack = (
      lane: SceneNode[],
      border: number,
      dir: 1 | -1,
    ): { near: number; far: number; rows: SceneNode[][] } => {
      const near = border + dir * (14 + trunksOf(lane) * TRUNK_STEP);
      const perRow = Math.max(
        1,
        Math.floor((span.right - span.left - 30) / 176),
      );
      const sorted = [...lane].sort((a, b) => xOf(a) - xOf(b));
      const rows: SceneNode[][] = [];
      let y = near + dir * 16;
      for (let i = 0; i < sorted.length; i += perRow) {
        const row = sorted.slice(i, i + perRow);
        const h = Math.max(...row.map((n) => n.h));
        const xs = spread(
          row.map((n) => ({ size: n.w, want: xOf(n) + 90 })),
          16,
        );
        const over = Math.max(0, (xs.at(-1) ?? 0) + 92 - span.right);
        for (const [j, n] of row.entries()) {
          n.x = (xs[j] ?? 0) - over;
          n.y = y + (dir * n.h) / 2;
        }
        rows.push(row);
        y += dir * (h + 20);
      }
      return { near, far: y + dir * 12, rows };
    };
    const upper = pack(top, midTop, -1);
    const lower = pack(low, midLow, 1);
    const lines = new Map([
      ...trunkLines(links, mid, columns, upper.rows, midTop, -1),
      ...trunkLines(links, mid, columns, lower.rows, midLow, 1),
    ]);
    const across = { x: span.left, w: span.right - span.left };
    const bands: Band[] = [
      ...(top.length > 0
        ? [
            {
              key: 'lane:top',
              ...across,
              y: upper.far,
              h: upper.near - upper.far,
              title: 'Кому что может прийти',
              role: 'message' as const,
              ...(links.some((l) => l.role === 'notifies') && top.length > 1
                ? { note: 'бывает не всё сразу' }
                : {}),
              kind: 'lane' as const,
            },
          ]
        : []),
      ...(low.length > 0
        ? [
            {
              key: 'lane:low',
              ...across,
              y: lower.near,
              h: lower.far - lower.near,
              foot: true,
              title: outcome.data.some((d) => d.sure)
                ? 'Что изменится'
                : 'Что может измениться',
              role: 'data' as const,
              kind: 'lane' as const,
            },
          ]
        : []),
    ];
    const roleOf = new Map(nodes.map((n) => [n.key, n.role]));
    const spots = new Map(mid.map((n) => [n.key, n]));
    const edges = links
      .filter((l) => roleOf.has(l.from) && roleOf.has(l.to))
      .map((l): SceneEdge => {
        const key = `${l.from}>${l.to}`;
        const points = lines.get(key) ?? via.get(key);
        const back = points ? undefined : backPoints(spots, l);
        return {
          key,
          from: l.from,
          to: l.to,
          role: roleOf.get(upright.has(l.to) ? l.to : l.from) ?? 'plain',
          style: lines.has(key) || back ? 'lane' : 'side',
          ...(back ? { points: back } : {}),
          ...(points ? { points } : {}),
          arrow: true,
          ...(l.soft ? { soft: true } : {}),
          wave: Math.max(waves.get(l.to) ?? 0, (waves.get(l.from) ?? 0) + 1),
        };
      });
    return {
      lines: { soft: { data: 'может и не измениться' } },
      scene: { nodes, edges, bands, trace: 'path', waves: true, focus: id },
      brief: cascadeBrief(ctx, root, result, outcome, people),
    };
  },
};

/**
 * Связь назад, к прошлой волне: входит в стороне от середины, чтобы не лечь
 * на встречную, которая из неё выходит.
 */
function backPoints(
  spots: ReadonlyMap<string, SceneNode>,
  link: Link,
): Point[] | undefined {
  const from = spots.get(link.from);
  const to = spots.get(link.to);
  if (!from || !to || from.x - from.w / 2 <= to.x + to.w / 2) return undefined;
  const down = to.y > from.y ? 1 : -1;
  const start = from.x - from.w / 2;
  const out = from.y + (down * from.h) / 4;
  const into = to.y - (down * to.h) / 4;
  return [
    [start, out],
    [start - 10, out],
    [start - 10, into],
    [to.x + to.w / 2 + 2, into],
  ];
}

/** Стволы от колонок к рядам одной полосы. */
function trunkLines(
  links: readonly Link[],
  mid: readonly SceneNode[],
  columns: Layered['columns'],
  rows: readonly (readonly SceneNode[])[],
  border: number,
  dir: 1 | -1,
): Map<string, Point[]> {
  const starts = new Map(mid.map((n) => [n.key, n]));
  const goals = new Map(rows.flat().map((n) => [n.key, n]));
  return trunks(
    links.flatMap((l) => {
      const from = starts.get(l.from);
      const to = goals.get(l.to);
      const column = columns.get(from?.wave ?? 0);
      return from && to && column
        ? [{ from, to, edge: column.x + column.w / 2 }]
        : [];
    }),
    { rows, border, dir },
  );
}

function cascadeBrief(
  ctx: LensContext,
  root: WebNode,
  result: DrawnCascade,
  outcome: Outcome,
  people: readonly Audience[],
): Brief {
  const { g } = ctx;
  const { otherCauses, links } = result;
  const { data, messages, program, answers, afterAnswer } = outcome;
  const said = totals(outcome);
  // Что из объявленных вызовов будет, граф не знает.
  const does = links.some((l) => l.role === 'calls' && l.soft)
    ? 'может сделать'
    : 'сделает';
  const lead = [
    said.changed && `изменится ${said.changed}`,
    said.maybe &&
      `${said.changed ? 'может измениться ещё' : 'может измениться'} ${said.maybe}`,
    said.messages && `может прийти ${said.messages}`,
    said.program && `программа сама ${does} ${said.program}`,
  ].filter(Boolean);
  const answered = afterWords(outcome);
  const back = root.kind === NODE.useCase ? entries(g, root.id) : [];
  const later = [
    ...afterAnswer.data.map((d) => d.node),
    ...afterAnswer.program,
    ...afterAnswer.messages,
  ];
  const isLoose =
    links.some((l) => l.soft) || messages.length > 1 || program.length > 0;
  return {
    lead: [
      lead.length > 0
        ? `${lead.join(', ')}.`.replace(/^./, (c) => c.toUpperCase())
        : 'Дальше ничего не следует.',
      answered,
      partWords(result),
    ]
      .filter(Boolean)
      .join(' '),
    sections: [
      ...section(
        'Что изменится',
        data.filter((d) => d.sure).map((d) => item(d.node, changeNote(d))),
        'data',
      ),
      ...section(
        'Что ещё может измениться',
        data
          .filter((d) => !d.sure)
          .map((d) =>
            item(d.node, 'программа это просматривает, может и изменить'),
          ),
        'data',
      ),
      ...section(
        'Кому что может прийти',
        messages.map((n) => item(n, gist(n.description))),
        'message',
      ),
      ...section(
        `Программа ${does} сама`,
        program.map((n) => item(n)),
        'program',
      ),
      ...section(
        'Человек может ответить кнопкой в сообщении',
        answers.map((n) => item(n)),
        'person',
      ),
      ...section(
        'Что будет, только если он ответит',
        later.map((n) => item(n, lookOf(g, n).word)),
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
        (DOERS.includes(root.kind) ? placesOf(g, root.id) : []).map((p) => ({
          key: p.stage.id,
          text: p.stage.label,
          note: p.process.label,
        })),
      ),
      ...(ctx.dev
        ? section(
            'Чем может отказать',
            g
              .targets(root.id, EDGE.failsWith)
              .map((n) => item(n, n.id.split('/').at(-1))),
            'fault',
          )
        : []),
    ],
    caveats: [
      ...[...otherCauses]
        .slice(0, 3)
        .map(
          ([event, others]) =>
            `«${label(g, event)}» случается и по другой причине: ${list(others)}.`,
        ),
      ...(isLoose
        ? [
            'Пунктир и «может» — бывает не всегда: при каких условиях, сказано в описаниях.',
          ]
        : []),
      ...(result.truncated
        ? [
            'Продолжение — у каждой операции: нажми на неё и выбери «Что будет, если это сделать».',
          ]
        : []),
    ],
  };
}

/** «сразу: студент ушёл с учёбы» — что изменилось, известно по событию. */
function changeNote({ now, news }: Change): string {
  if (!now) return 'следом';
  const [first] = news;
  if (!first) return 'сразу';
  // Событий несколько — какое случится, из графа не видно.
  return news.length > 1
    ? `сразу; возможны события: ${list(news)}`
    : `сразу: ${newsWords(first)}`;
}

/** Событие данных словами: «студент ушёл с учёбы». */
export function newsWords({ label }: WebNode): string {
  return label.charAt(0).toLowerCase() + label.slice(1);
}
