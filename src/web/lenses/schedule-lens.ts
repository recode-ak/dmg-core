import {
  type Audience,
  audiences,
  isGuessed,
  NO_AUDIENCE,
} from '../graph/audiences';
import { EDGE, NODE } from '../graph/kinds';
import { type Outcome, type Timetable, timetable } from '../graph/schedule';
import { uniqueBy } from '../graph/unique-by';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import { spread } from '../scene/layout';
import type {
  Band,
  BriefSection,
  SceneEdge,
  SceneNode,
} from '../scene/scene.types';
import { heightFor } from '../scene/text';
import { codeTime, viewerOffset, whenRuns } from './clock';
import type { Lens, LensContext } from './lens.types';
import { card, gist, item, reasonWords, section } from './lens-kit';
import { count } from './words';

/** Столбцы: ширина и середина. */
const WHEN = { w: 156, x: 78 };
const JOB = { w: 310, x: 357 };
const MAY = { w: 310, x: 727 };
const WHO = { w: 192, x: 1108 };
const LANE = { left: -14, right: 896, pad: 9, gap: 8 };
const ROW_GAP = 5;

const whenKey = (t: Timetable): string => `when:${t.key}`;
const laneKey = (t: Timetable): string => `lane:${t.key}`;
const whoKey = (a: Audience): string => `who:${a.key}`;
/** Отклики программы — тоже адресат: событие на них не кончается. */
const ITSELF = 'who:program';

export const scheduleLens: Lens = {
  id: 'schedule',
  tab: 'По расписанию',
  question: 'Что программа проверяет сама и что из этого выходит',
  words:
    'расписание время час ночь ночью утро утром день днём вечер вечером неделя месяц когда',
  more: true,
  available: (g) => g.ofKind(NODE.job).length > 0,
  build(ctx) {
    const { g } = ctx;
    const offset = ctx.offset ?? viewerOffset();
    const all = timetable(g, offset);
    const lanes: Lane[] = [];
    let y = 0;
    for (const t of all) {
      const lane = laneOf(ctx, t, y, offset);
      lanes.push(lane);
      y += lane.band.h + LANE.gap;
    }
    const outcomes = all.flatMap((t) => t.jobs).flatMap((j) => j.outcomes);
    const ends = endsOf(ctx, outcomes, lanes);
    const jobs = all.reduce((n, t) => n + t.jobs.length, 0);
    const times = all.flatMap(({ schedule }) => codeTime(schedule) ?? []);
    const silent = all.some((t) => t.jobs.some((j) => j.outcomes.length === 0));
    return {
      scene: {
        nodes: [...lanes.flatMap((l) => l.nodes), ...ends.nodes],
        edges: [...lanes.flatMap((l) => l.edges), ...ends.edges],
        bands: lanes.map((l) => l.band),
        trace: 'path',
      },
      lines: {
        // Цвет — у того, что случится: запускает здесь всегда программа.
        solid: {
          person: 'действие, которое делает и человек',
          program: 'действие программы',
          event: 'событие',
          plain: 'получатель не назван',
        },
        soft: 'может случиться',
      },
      brief: {
        lead: `${count(jobs, 'проверка', 'проверки', 'проверок')} без участия человека. Слева направо: когда — что проверяет — что может случиться — кому придёт и сколько разных сообщений.`,
        sections: [
          ...all.flatMap((t) => whenSection(g, t, offset)),
          ...endSections(g, outcomes),
        ],
        caveats: [
          'Пунктир: случится, только если программа что-то нашла. Условие — в описании проверки.',
          ...(times.length > 0
            ? [
                `Час — по часам этого компьютера; в коде: ${[...new Set(times)].join(', ')}.`,
              ]
            : []),
          ...(silent
            ? [
                'Проверка без стрелки: ни событие, ни вызов после неё не объявлены, что она делает — в описании.',
              ]
            : []),
          ...(isGuessed(outcomes.flatMap((o) => o.messages))
            ? ['Получатель назван словами из описания сообщения.']
            : []),
          'Показан один шаг. Что программа сделает дальше — двойной щелчок по проверке или событию.',
        ],
      },
    };
  },
};

/** Полоса рисунка в словах. */
export interface HourFacts {
  readonly lane: string;
  readonly when: string;
  readonly jobs: readonly WebNode[];
  readonly outcomes: readonly WebNode[];
  /** Кому напишет: «Студенту», «Ментору». */
  readonly people: readonly string[];
  readonly reactions: readonly WebNode[];
}

/** Полосы рисунка по часам: что проверяет, что может случиться, кому придёт. */
export function hourFacts(g: WebGraph, offset = viewerOffset()): HourFacts[] {
  return timetable(g, offset).map((t) => {
    const outcomes = t.jobs.flatMap((j) => j.outcomes);
    return {
      lane: laneKey(t),
      when: whenWords(t, offset),
      jobs: t.jobs.map((j) => j.job),
      outcomes: uniqueBy(
        outcomes.map((o) => o.node),
        (n) => n.id,
      ),
      people: heard(g, outcomes)
        .filter((p) => p.who.label !== NO_AUDIENCE)
        .map((p) => p.who.label),
      reactions: reactionsOf(outcomes),
    };
  });
}

function whenWords({ schedule }: Timetable, offset: number): string {
  const words = whenRuns(schedule, offset);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

interface Lane {
  readonly nodes: SceneNode[];
  readonly edges: SceneEdge[];
  readonly band: Band;
  /** Узлы исходов этой полосы — по `id` узла графа. */
  readonly outcomes: ReadonlyMap<string, SceneNode>;
}

function laneOf(
  ctx: LensContext,
  t: Timetable,
  top: number,
  offset: number,
): Lane {
  const key = whenKey(t);
  const words = {
    key,
    x: WHEN.x,
    y: 0,
    w: WHEN.w,
    shape: 'card' as const,
    role: 'program' as const,
    glyph: 'clock' as const,
    main: true,
    title: whenWords(t, offset),
  };
  const when: SceneNode = { ...words, h: heightFor(words, ctx.measure, 36) };
  const edges: SceneEdge[] = [];
  const outcomes = new Map<string, SceneNode>();
  const jobs = t.jobs.map(({ job, outcomes: found }) => {
    const node = { ...card(ctx, job, { w: JOB.w, dense: true }), x: JOB.x };
    edges.push({
      key: `${key}>${job.id}`,
      from: key,
      to: job.id,
      role: 'program',
      style: 'side',
      width: 1.6,
    });
    for (const o of found) {
      // Один исход у нескольких полос — свой узел в каждой: линии не идут через полосы.
      const own = `${t.key}|${o.node.id}`;
      const known = outcomes.get(o.node.id);
      const to = known ?? {
        ...card(ctx, o.node, { key: own, w: MAY.w, dense: true }),
        x: MAY.x,
      };
      outcomes.set(o.node.id, to);
      edges.push({
        key: `${job.id}>${own}`,
        from: job.id,
        to: own,
        role: to.role,
        style: 'side',
        soft: true,
        arrow: true,
        width: 1.6,
      });
    }
    return node;
  });
  const found = [...outcomes.values()];
  const inner = Math.max(when.h, tall(jobs), tall(found));
  const middle = top + LANE.pad + inner / 2;
  // Длинный столбец стоит ровно, короткий подстраивается под соседей.
  const [first, second] =
    tall(jobs) >= tall(found) ? [jobs, found] : [found, jobs];
  stack(first, middle);
  follow(second, first, edges);
  when.y = middle;
  const h = inner + 2 * LANE.pad;
  return {
    nodes: [when, ...jobs, ...found],
    edges,
    outcomes,
    band: {
      key: laneKey(t),
      x: LANE.left,
      y: top,
      w: LANE.right - LANE.left,
      h,
      title: '',
      role: 'program',
      kind: 'lane',
    },
  };
}

function tall(nodes: readonly SceneNode[]): number {
  return nodes.reduce((sum, n) => sum + n.h + ROW_GAP, -ROW_GAP);
}

function stack(nodes: readonly SceneNode[], middle: number): void {
  let y = middle - tall(nodes) / 2;
  for (const node of nodes) {
    node.y = y + node.h / 2;
    y += node.h + ROW_GAP;
  }
}

function follow(
  nodes: readonly SceneNode[],
  fixed: readonly SceneNode[],
  edges: readonly SceneEdge[],
): void {
  const at = new Map(fixed.map((n) => [n.key, n.y]));
  const want = (key: string): number => {
    const ys = edges.flatMap((e) =>
      e.from === key
        ? (at.get(e.to) ?? [])
        : e.to === key
          ? (at.get(e.from) ?? [])
          : [],
    );
    return ys.reduce((a, b) => a + b, 0) / Math.max(1, ys.length);
  };
  const ys = spread(
    nodes.map((n) => ({ size: n.h, want: want(n.key) })),
    ROW_GAP,
  );
  nodes.forEach((node, i) => {
    node.y = ys[i] ?? 0;
  });
}

/** Кому: получатели и сама программа — один столбец на все полосы. */
function endsOf(
  ctx: LensContext,
  outcomes: readonly Outcome[],
  lanes: readonly Lane[],
): { nodes: SceneNode[]; edges: SceneEdge[] } {
  const wanted = new Map<string, number[]>();
  const edges: SceneEdge[] = [];
  const connect = (o: Outcome, to: string, role: SceneEdge['role']): void => {
    for (const lane of lanes) {
      const from = lane.outcomes.get(o.node.id);
      if (!from || edges.some((e) => e.key === `${from.key}>${to}`)) continue;
      wanted.set(to, [...(wanted.get(to) ?? []), from.y]);
      edges.push({
        key: `${from.key}>${to}`,
        from: from.key,
        to,
        role,
        style: 'side',
        arrow: true,
        width: 1.8,
      });
    }
  };
  const people = heard(ctx.g, outcomes);
  for (const o of outcomes) {
    for (const { who } of people.filter((p) =>
      p.messages.some((m) => o.messages.includes(m)),
    ))
      connect(o, whoKey(who), who.label === NO_AUDIENCE ? 'plain' : 'message');
    if (o.reactions.length > 0) connect(o, ITSELF, 'program');
  }
  const reactions = reactionsOf(outcomes);
  const nodes = [
    ...people.map(({ who, messages }) => ({
      key: whoKey(who),
      role:
        who.label === NO_AUDIENCE ? ('plain' as const) : ('message' as const),
      glyph: 'message' as const,
      title: `${who.label}\u00a0·\u00a0${messages.length}`,
    })),
    ...(reactions.length > 0
      ? [
          {
            key: ITSELF,
            role: 'program' as const,
            glyph: 'bolt' as const,
            title: `Программа сама\u00a0·\u00a0${reactions.length}`,
          },
        ]
      : []),
  ].map((base): SceneNode => {
    const full = {
      ...base,
      x: WHO.x,
      y: 0,
      w: WHO.w,
      shape: 'card' as const,
      main: true,
    };
    return { ...full, h: heightFor(full, ctx.measure, 42) };
  });
  const mean = (key: string): number => {
    const ys = wanted.get(key) ?? [0];
    return ys.reduce((a, b) => a + b, 0) / ys.length;
  };
  nodes.sort((a, b) => mean(a.key) - mean(b.key));
  spread(
    nodes.map((n) => ({ size: n.h, want: mean(n.key) })),
    16,
  ).forEach((y, i) => {
    const node = nodes[i];
    if (node) node.y = y;
  });
  return { nodes, edges };
}

/** Получатели и только те их сообщения, что приходят по расписанию. */
function heard(
  g: WebGraph,
  outcomes: readonly Outcome[],
): { who: Audience; messages: WebNode[] }[] {
  const sent = new Set(outcomes.flatMap((o) => o.messages));
  return audiences(g)
    .map((who) => ({
      who,
      messages: who.notifications.filter((n) => sent.has(n)),
    }))
    .filter((x) => x.messages.length > 0);
}

function reactionsOf(outcomes: readonly Outcome[]): WebNode[] {
  return uniqueBy(
    outcomes.flatMap((o) => o.reactions),
    (n) => n.id,
  );
}

function whenSection(
  g: WebGraph,
  t: Timetable,
  offset: number,
): BriefSection[] {
  const items = t.jobs.map(({ job }) => {
    const data = g.targets(job.id, EDGE.touches).map((a) => `«${a.label}»`);
    const looks = data.length > 0 ? `Смотрит: ${data.join(', ')}. ` : '';
    return item(job, `${looks}${gist(job.description)}`);
  });
  return section(whenWords(t, offset), items, 'program').map((s) => ({
    ...s,
    key: whenKey(t),
  }));
}

function endSections(
  g: WebGraph,
  outcomes: readonly Outcome[],
): BriefSection[] {
  const cause = (
    n: WebNode,
    of: (o: Outcome) => readonly WebNode[],
  ): string | undefined =>
    reasonWords(
      n.label,
      uniqueBy(
        outcomes.filter((o) => of(o).includes(n)).map((o) => o.node),
        (x) => x.id,
      ),
    );
  return [
    ...heard(g, outcomes).flatMap(({ who, messages }) =>
      section(
        who.label,
        messages.map((n) =>
          item(
            n,
            cause(n, (o) => o.messages),
          ),
        ),
        'message',
      ).map((s) => ({ ...s, key: whoKey(who) })),
    ),
    ...section(
      'Программа откликнется сама',
      reactionsOf(outcomes).map((n) =>
        item(
          n,
          cause(n, (o) => o.reactions),
        ),
      ),
      'program',
    ).map((s) => ({ ...s, key: ITSELF })),
  ];
}
