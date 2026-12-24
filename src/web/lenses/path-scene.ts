import { EDGE } from '../graph/kinds';
import type { ProcessModel, Transition } from '../graph/process-model';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import { spread, wrap } from '../scene/layout';
import type { Scene, SceneEdge, SceneNode } from '../scene/scene.types';
import { heightFor } from '../scene/text';
import type { LensContext } from './lens.types';
import type { Turns } from './path-turns';

const STAGE = 216;
/** От этапа до фишек поворотов. */
const REACH = 28;
const CHIP = 208;
const CHIP_GAP = 5;
/** Просвет между строками этапов. */
const GAP = 34;
/** Шаг веток, которые идут вдоль пути. */
const LANE = 12;
const END = { w: 150, h: 54 };
/** Фишки этапа в стороне: их левый край и стебель слева от них, от середины карточки. */
const HANG = { left: -STAGE / 2 + 20, stem: -STAGE / 2 + 7 };
/** Подпись основного хода: левый край этапа и сколько ей места. */
const TRACK = { x: -STAGE / 2 + 14, room: STAGE - 36, line: 16 };

/** Ключ исхода пути на рисунке. */
export function endKey(process: string, outcome: string): string {
  return `end:${process}:${outcome}`;
}

export function stepWords({ nested, when }: Transition): string {
  return nested ? `«${nested.label}» → ${when.toLowerCase()}` : when;
}

interface Exit {
  readonly key: string;
  readonly text: string;
  readonly from: string;
  readonly to?: string;
  readonly outcome?: string;
  readonly side: -1 | 1;
  /** Вложенный путь: фишка ведёт к нему, а не с этапа. */
  readonly process?: WebNode;
}

interface Chip {
  readonly exit: Exit;
  readonly node: SceneNode;
}

/**
 * Схема пути: вниз — основной ход, по бокам — фишки поворотов, справа — исходы
 * и этапы в стороне. Линии к одному этапу сливаются в ветку, как на схеме метро.
 */
export function pathScene(
  ctx: LensContext,
  { process, stages, outcomes }: ProcessModel,
  { main, aside, straight, turns }: Turns,
): Scene {
  const { g, measure } = ctx;
  const nodes: SceneNode[] = [];
  const edges: SceneEdge[] = [];
  const exits = [
    ...stages.flatMap((s) => nestedExits(g, s)),
    ...turns.map(
      ({ key, step, self, side }): Exit => ({
        key,
        text: self ? `↺ ${stepWords(step)}` : stepWords(step),
        from: step.from,
        side,
        ...(step.to && !self ? { to: step.to } : {}),
        ...(step.outcome ? { outcome: step.outcome } : {}),
      }),
    ),
  ];
  const chipsOf = (stage: WebNode): Chip[] =>
    exits
      .filter((e) => e.from === stage.id)
      .map((exit) => ({ exit, node: chipOf(ctx, exit) }));
  const cards = new Map<string, SceneNode>();
  const chips = new Map<string, Chip>();

  // Основной ход — строками сверху вниз.
  let y = 0;
  for (const [i, stage] of main.entries()) {
    const card = stageCard(ctx, stage, i + 1);
    card.y = y + card.h / 2;
    cards.set(stage.id, card);
    const mine = chipsOf(stage);
    const sides = ([-1, 1] as const).map((side) => {
      let top = y + 20;
      for (const chip of mine.filter((c) => c.exit.side === side)) {
        chip.node.x = side * (STAGE / 2 + REACH + chip.node.w / 2);
        chip.node.y = top + chip.node.h / 2;
        chips.set(chip.exit.key, chip);
        edges.push(branch(chip, 'side'));
        top += chip.node.h + CHIP_GAP;
      }
      return top - y;
    });
    const next = main[i + 1];
    const label = straight
      .filter((t) => t.from === stage.id)
      .flatMap((t) =>
        wrap(stepWords(t), TRACK.room, 2, (text) => measure(text, 14)),
      );
    const gap = GAP + Math.max(0, label.length - 1) * TRACK.line;
    const row = Math.max(card.h + gap, ...sides.map((s) => s + 10));
    if (next && label.length > 0)
      edges.push({
        key: `${stage.id}>${next.id}`,
        from: stage.id,
        to: next.id,
        role: 'person',
        style: 'lane',
        arrow: true,
        width: 3,
        label: label.join('\n'),
        points: [
          [TRACK.x, y + card.h],
          [TRACK.x, y + row],
        ],
      });
    y += row;
  }

  const reach = (side: -1 | 1): number =>
    Math.max(
      0,
      ...[...chips.values()]
        .filter((c) => c.exit.side === side)
        .map(({ node }) => Math.abs(node.x) + node.w / 2),
    );
  const left = reach(-1);
  const right = reach(1);
  const order = new Map(stages.map((s, i) => [s.id, i]));
  const isAside = (id: string): boolean => aside.some((s) => s.id === id);
  const lanes = (fits: (e: Exit) => boolean): string[] =>
    [...new Set(exits.filter(fits).flatMap((e) => e.to ?? []))].sort(
      (a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0),
    );
  const back = lanes((e) => e.side === -1 && !isAside(e.from));
  const beyond = lanes((e) => e.side === 1 || isAside(e.from));

  // Правый край: этапы в стороне и исходы — напротив тех, кто к ним ведёт.
  const middle = right + 18 + beyond.length * LANE + 26 + CHIP / 2;
  /** Правый край фишек под этапом в стороне. */
  const hung = middle + HANG.left + CHIP;
  const heightOf = (key: string): number | undefined => chips.get(key)?.node.y;
  const wanted = (from: readonly Exit[]): number => {
    const ys = from.flatMap((e) => heightOf(e.key) ?? []);
    return ys.length > 0 ? ys.reduce((a, b) => a + b, 0) / ys.length : y;
  };
  const blocks = aside.map((stage) => {
    const card = stageCard(ctx, stage);
    const mine = chipsOf(stage);
    const size = mine.reduce((sum, c) => sum + c.node.h + CHIP_GAP, card.h + 6);
    const put = (at: number): void => {
      card.x = middle;
      card.y = at - size / 2 + card.h / 2;
      cards.set(stage.id, card);
      let top = at - size / 2 + card.h + 6;
      for (const chip of mine) {
        chip.node.x = middle + HANG.left + chip.node.w / 2;
        chip.node.y = top + chip.node.h / 2;
        chips.set(chip.exit.key, chip);
        edges.push(branch(chip, 'lane', card));
        top += chip.node.h + CHIP_GAP;
      }
    };
    const want = wanted(exits.filter((e) => e.to === stage.id));
    return { size, want, put };
  });
  const ends = new Map<string, SceneNode>();
  const placeEnd = (name: string, x: number, at: number): void => {
    ends.set(name, endNode(process.id, outcomes, name, x, at));
  };
  const near = outcomes.filter(
    (o) => !exits.some((e) => e.outcome === o.name && isAside(e.from)),
  );
  const column = [
    ...blocks,
    ...near.map(({ name }) => ({
      size: END.h,
      want: wanted(exits.filter((e) => e.outcome === name)),
      put: (at: number) => placeEnd(name, middle, at),
    })),
  ].sort((a, b) => a.want - b.want);
  within(spread(column, 18), column, y).forEach((at, i) => {
    column[i]?.put(at);
  });
  const far = outcomes
    .filter((o) => !near.includes(o))
    .map((o) => ({
      o,
      size: END.h,
      want: wanted(exits.filter((e) => e.outcome === o.name)),
    }))
    .sort((a, b) => a.want - b.want);
  spread(far, 18).forEach((at, i) => {
    const name = far[i]?.o.name;
    if (name) placeEnd(name, hung + 46 + END.w / 2, at);
  });

  const roof = Math.min(
    ...[...cards.values()].flatMap((c) =>
      c.x === middle ? c.y - c.h / 2 - 9 : [],
    ),
  );
  for (const { exit, node } of chips.values()) {
    const dir = isAside(exit.from) ? (exit.to ? -1 : 1) : exit.side;
    const edge = node.x + (dir * node.w) / 2;
    const goal = exit.to ? cards.get(exit.to) : undefined;
    if (goal) {
      const mine = dir === exit.side && dir === -1 && !isAside(exit.from);
      const i = (mine ? back : beyond).indexOf(goal.key);
      const lane = mine
        ? -(left + 18 + (back.length - 1 - i) * LANE)
        : right + 18 + i * LANE;
      // Ветка входит в этап выше его середины: из неё выходят повороты.
      const port = goal.y - goal.h / 2 + 9;
      const face = goal.x + (Math.sign(lane - goal.x) * goal.w) / 2;
      edges.push({
        ...flow(exit.key, goal.key),
        style: 'lane',
        width: 1.6,
        points: [
          [edge, node.y],
          [lane, node.y],
          [lane, port],
          [face, port],
        ],
      });
    }
    const end = exit.outcome ? ends.get(exit.outcome) : undefined;
    if (end) {
      const line = flow(exit.key, end.key);
      const out = isAside(exit.from) ? hung : right;
      if (end.x > middle && !isAside(exit.from)) {
        // До дальнего исхода — поверх этапов в стороне, а не под ними.
        const rise = middle - CHIP / 2 - 13;
        const drop = hung + 20;
        edges.push({
          ...line,
          style: 'lane',
          width: 1.8,
          points: [
            [edge, node.y],
            [rise, node.y],
            [rise, roof],
            [drop, roof],
            [drop, end.y],
            [end.x - end.w / 2, end.y],
          ],
        });
      } else {
        // Сначала прямо до края фишек, потом к исходу — соседние не задеты.
        edges.push({
          ...line,
          style: 'side',
          ...(out > edge + 1 ? { points: [[out, node.y]] } : {}),
          width: 1.8,
        });
      }
    }
  }
  nodes.push(
    ...cards.values(),
    ...[...chips.values()].map((c) => c.node),
    ...ends.values(),
  );
  return { nodes, edges, bands: [], trace: 'near' };
}

function nestedExits(g: WebGraph, stage: WebNode): Exit[] {
  return g.targets(stage.id, EDGE.nests).map((process) => ({
    key: `nest:${stage.id}:${process.id}`,
    text: `Внутри этапа: ${process.label}`,
    from: stage.id,
    side: -1,
    process,
  }));
}

function chipOf({ measure }: LensContext, exit: Exit): SceneNode {
  const base = {
    key: exit.key,
    ...(exit.process ? { id: exit.process.id, loose: true } : {}),
    x: 0,
    y: 0,
    w: Math.min(CHIP, Math.ceil(measure(exit.text, 15)) + 22),
    shape: 'chip' as const,
    role: 'plain' as const,
    title: exit.text,
  };
  return { ...base, h: heightFor(base, measure, 25) };
}

/** Карточка этапа; номера нет — этап в стороне от основного хода. */
function stageCard(
  { measure, dev }: LensContext,
  stage: WebNode,
  mark?: number,
): SceneNode {
  const who = (stage.props.who ?? []).map((w) => w.label).join(' · ');
  const base = {
    key: stage.id,
    id: stage.id,
    x: 0,
    y: 0,
    w: STAGE,
    shape: 'card' as const,
    role: 'plain' as const,
    ...(mark ? { mark: String(mark) } : { glyph: 'stage' as const }),
    title: stage.label,
    sub: stage.props.outside
      ? `вне программы · ${who}`
      : dev
        ? `${stage.kind} · ${stage.id.split('/').at(-1)}`
        : who,
    loose: Boolean(stage.props.outside),
  };
  return { ...base, h: heightFor(base, measure, 50) };
}

function endNode(
  process: string,
  outcomes: ProcessModel['outcomes'],
  name: string,
  x: number,
  y: number,
): SceneNode {
  return {
    key: endKey(process, name),
    x,
    y,
    w: END.w,
    h: END.h,
    shape: 'end',
    role: 'plain',
    title: outcomes.find((o) => o.name === name)?.label ?? name,
  };
}

/** Линия от этапа к своей фишке; под карточкой в стороне фишки висят на стебле. */
function branch(
  { exit, node }: Chip,
  style: 'side' | 'lane',
  card?: SceneNode,
): SceneEdge {
  return {
    key: `${exit.from}>${exit.key}`,
    from: exit.from,
    to: exit.key,
    role: 'plain',
    style,
    ...(card
      ? {
          points: [
            [card.x + HANG.stem, card.y + card.h / 2],
            [card.x + HANG.stem, node.y],
            [node.x - node.w / 2, node.y],
          ],
        }
      : {}),
    width: 1.4,
    ...(exit.process ? { soft: true } : {}),
  };
}

function flow(
  from: string,
  to: string,
): Pick<SceneEdge, 'key' | 'from' | 'to' | 'role' | 'arrow'> {
  return { key: `${from}>${to}`, from, to, role: 'data', arrow: true };
}

/** Сдвигает столбец целиком, чтобы он не вылез за высоту пути. */
function within(
  at: readonly number[],
  items: readonly { readonly size: number }[],
  height: number,
): number[] {
  const top = (at[0] ?? 0) - (items[0]?.size ?? 0) / 2;
  const low = (at.at(-1) ?? 0) + (items.at(-1)?.size ?? 0) / 2;
  const shift = Math.max(-top, Math.min(0, height - low));
  return at.map((y) => y + (top < 0 || low > height ? shift : 0));
}
