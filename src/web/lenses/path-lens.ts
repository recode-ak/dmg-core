import { processModel } from '../graph/process-model';
import type { WebNode } from '../graph/web-graph.types';
import { spread } from '../scene/layout';
import type { BriefItem, SceneEdge, SceneNode } from '../scene/scene.types';
import { heightFor } from '../scene/text';
import type { Lens } from './lens.types';
import { EMPTY, label, section } from './lens-kit';
import { stageView } from './stage-scene';
import { count } from './words';

/** Ключ исхода пути на рисунке. */
export function endKey(process: string, outcome: string): string {
  return `end:${process}:${outcome}`;
}

export const pathLens: Lens = {
  id: 'path',
  tab: 'Путь',
  question: 'Как проходит',
  subjects: (g) =>
    [
      { title: 'Пути людей', nodes: g.ofKind('process') },
      ...g.ofKind('process').map((p) => ({
        title: `Этапы: ${p.label}`,
        nodes: processModel(g, p.id)?.stages ?? [],
      })),
    ].filter((x) => x.nodes.length > 0),
  weight: (_, n) => (n.props.stages ?? []).length,
  jump(_, node) {
    if (node.kind === 'process')
      return { id: node.id, text: 'Показать этот путь' };
    return node.kind === 'processStage'
      ? { id: node.id, text: 'Что происходит на этапе' }
      : undefined;
  },
  build(ctx, id) {
    const { g, measure } = ctx;
    const node = g.node(id);
    if (node?.kind === 'processStage') return stageView(ctx, node);
    const model = processModel(g, id);
    if (!model) return EMPTY;
    const { stages, outcomes, transitions } = model;
    const W = 250;
    const GAP = 42;
    const index = new Map(stages.map((s, i) => [s.id, i]));
    const words = (t: (typeof transitions)[number]): string =>
      t.nested ? `«${t.nested.label}» → ${t.when.toLowerCase()}` : t.when;
    const nodes: SceneNode[] = [];
    const edges: SceneEdge[] = [];
    interface Exit {
      key: string;
      text: string;
      from: string;
      to?: string;
      outcome?: string;
      self: boolean;
      side: -1 | 1;
      process?: WebNode;
    }
    const exits: Exit[] = [];
    const straight = new Map<string, string[]>();
    transitions.forEach((t, n) => {
      const from = index.get(t.from) ?? 0;
      const to = t.to ? index.get(t.to) : undefined;
      if (to === from && t.nested) return;
      if (to === from + 1) {
        straight.set(t.from, [...(straight.get(t.from) ?? []), words(t)]);
        return;
      }
      const side = to === undefined || to > from ? 1 : -1;
      exits.push({
        key: `exit:${t.from}:${n}`,
        text: to === from ? `↺ ${words(t)}` : words(t),
        from: t.from,
        self: to === from,
        side,
        ...(t.to && to !== from ? { to: t.to } : {}),
        ...(t.outcome ? { outcome: t.outcome } : {}),
      });
    });
    for (const stage of stages) {
      for (const p of g.targets(stage.id, 'nests'))
        exits.unshift({
          key: `nest:${stage.id}:${p.id}`,
          text: `Внутри этапа: ${p.label}`,
          from: stage.id,
          self: true,
          side: -1,
          process: p,
        });
    }
    const chipW = (text: string): number =>
      Math.min(300, Math.ceil(measure(text, 15)) + 22);
    const rowTop = new Map<string, number>();
    let y = 0;
    stages.forEach((stage, i) => {
      const who = (stage.props.who ?? []).map((w) => w.label).join(' · ');
      const base = {
        key: stage.id,
        id: stage.id,
        x: 0,
        y: 0,
        w: W,
        shape: 'card' as const,
        role: 'plain' as const,
        mark: String(i + 1),
        title: stage.label,
        sub: stage.props.outside
          ? `вне программы · ${who}`
          : ctx.dev
            ? `processStage · ${stage.id.split('/').at(-1)}`
            : who,
        loose: Boolean(stage.props.outside),
      };
      const h = heightFor(base, measure, 50);
      const sides = [-1, 1].map((side) => {
        const mine = exits
          .filter((e) => e.from === stage.id && e.side === side)
          .map((e) => {
            const chip = {
              key: e.key,
              ...(e.process ? { id: e.process.id } : {}),
              x: 0,
              y: 0,
              w: chipW(e.text),
              shape: 'chip' as const,
              role: 'plain' as const,
              title: e.text,
              ...(e.process ? { loose: true } : {}),
            };
            return {
              exit: e,
              chip: { ...chip, h: heightFor(chip, measure, 25) },
            };
          });
        let top = y + 20;
        for (const { exit, chip } of mine) {
          nodes.push({
            ...chip,
            x: side * (W / 2 + 40 + chip.w / 2),
            y: top + chip.h / 2,
          });
          edges.push({
            key: `${stage.id}>${exit.key}`,
            from: stage.id,
            to: exit.key,
            role: 'plain',
            style: 'side',
            width: 1.4,
            ...(exit.process ? { soft: true } : {}),
          });
          top += chip.h + 5;
        }
        return top - y;
      });
      rowTop.set(stage.id, y);
      nodes.push({ ...base, h, y: y + h / 2 });
      const labels = straight.get(stage.id) ?? [];
      const next = stages[i + 1];
      const gap = GAP + Math.max(0, labels.length - 1) * 16;
      const row = Math.max(h + gap, ...sides.map((s) => s + 14));
      if (next && labels.length > 0)
        edges.push({
          key: `${stage.id}>${next.id}`,
          from: stage.id,
          to: next.id,
          role: 'person',
          style: 'lane',
          arrow: true,
          width: 3,
          label: labels.join('\n'),
          points: [
            [-W / 2 + 20, y + h],
            [-W / 2 + 20, y + row],
          ],
        });
      y += row;
    });
    // Линии к одному этапу сливаются в общую ветку, как на схеме метро.
    const reach = (side: -1 | 1): number =>
      Math.max(
        0,
        ...nodes
          .filter((n) => n.shape === 'chip' && Math.sign(n.x) === side)
          .map((n) => Math.abs(n.x) + n.w / 2),
      );
    for (const side of [-1, 1] as const) {
      const goals = [
        ...new Set(
          exits
            .filter((e) => e.side === side && e.to)
            .map((e) => e.to as string),
        ),
      ].sort((a, b) => (index.get(a) ?? 0) - (index.get(b) ?? 0));
      const base = reach(side) + 18;
      goals.forEach((goal, i) => {
        const lane =
          side * (base + (side === 1 ? i : goals.length - 1 - i) * 14);
        const port = (rowTop.get(goal) ?? 0) + 9;
        for (const e of exits.filter((x) => x.side === side && x.to === goal)) {
          const chip = nodes.find((n) => n.key === e.key);
          if (!chip) continue;
          const edge = chip.x + (side * chip.w) / 2;
          edges.push({
            key: `${e.key}>${goal}`,
            from: e.key,
            to: goal,
            role: 'data',
            style: 'lane',
            arrow: true,
            width: 1.6,
            points: [
              [edge, chip.y],
              [lane, chip.y],
              [lane, port],
              [side * (W / 2), port],
            ],
          });
        }
      });
    }
    const ends = outcomes
      .map((o) => {
        const from = exits.filter((e) => e.outcome === o.name);
        const ys = from.flatMap(
          (e) => nodes.find((n) => n.key === e.key)?.y ?? [],
        );
        return {
          o,
          from,
          want: ys.length > 0 ? ys.reduce((a, b) => a + b, 0) / ys.length : y,
        };
      })
      .sort((a, b) => a.want - b.want);
    const right = reach(1) + 150 + 92;
    const size = 54;
    spread(
      ends.map((e) => ({ size, want: e.want })),
      18,
    ).forEach((at, i) => {
      const end = ends[i];
      if (!end) return;
      const key = endKey(id, end.o.name);
      nodes.push({
        key,
        x: right,
        y: at,
        w: 176,
        h: size,
        shape: 'end',
        role: 'plain',
        title: end.o.label,
      });
      for (const e of end.from)
        edges.push({
          key: `${e.key}>${key}`,
          from: e.key,
          to: key,
          role: 'data',
          style: 'side',
          arrow: true,
          width: 1.8,
        });
    });
    const exitLines = stages.map((s): BriefItem => {
      const mine = transitions.filter(
        (t) =>
          t.from === s.id &&
          t.to !== s.id &&
          (t.to === undefined ||
            (index.get(t.to) ?? 0) !== (index.get(s.id) ?? 0) + 1),
      );
      const goal = (t: (typeof transitions)[number]): string =>
        t.to
          ? `«${label(g, t.to)}»`
          : `конец: «${outcomes.find((o) => o.name === t.outcome)?.label ?? t.outcome ?? 'не назван'}»`;
      return {
        key: s.id,
        text: s.label,
        note:
          mine.length > 0
            ? mine.map((t) => `${words(t)} → ${goal(t)}`).join('; ')
            : 'только дальше',
      };
    });
    return {
      scene: { nodes, edges, bands: [], trace: 'near' },
      brief: {
        lead: `${model.process.description} ${count(stages.length, 'этап', 'этапа', 'этапов')}, ${count(outcomes.length, 'исход', 'исхода', 'исходов')}. Вниз — основной ход, вправо — уход вперёд или конец, влево — возврат.`,
        sections: section('Где можно свернуть', exitLines),
        caveats: [
          'Условия переходов — словами автора. Как часто бывает каждый и какая кнопка к нему ведёт, граф не знает.',
          'Двойной щелчок по этапу — что на нём происходит: кто что делает и кому что придёт.',
        ],
      },
    };
  },
};
