import { stateMachine } from '../graph/state-machine';
import { layered, nearestRanks } from '../scene/layout';
import type { SceneEdge, SceneNode } from '../scene/scene.types';
import { heightFor } from '../scene/text';
import type { Lens } from './lens.types';
import { EMPTY, put, section } from './lens-kit';
import { count } from './words';

export const statesLens: Lens = {
  id: 'states',
  tab: 'Состояния',
  question: 'Какие бывают состояния у данных',
  subjects: (g) =>
    [
      {
        title: 'Данные с переходами',
        nodes: g
          .ofKind('aggregate')
          .filter((a) => stateMachine(a).moves.length > 0),
      },
    ].filter((x) => x.nodes.length > 0),
  more: true,
  weight: (_, n) => stateMachine(n).moves.length,
  jump: (_, node) =>
    node.kind === 'aggregate' && stateMachine(node).moves.length > 0
      ? { id: node.id, text: 'Какие бывают состояния' }
      : undefined,
  build(ctx, id) {
    const root = ctx.g.node(id);
    if (!root) return EMPTY;
    const { statuses, moves } = stateMachine(root);
    const key = (name: string): string => `state:${id}:${name}`;
    const active = moves.filter((m) => m.from !== m.to);
    // Начала — первое состояние автора и те, куда переходов нет.
    const names = statuses.map((s) => s.name);
    const rank = nearestRanks(
      names,
      active,
      names.filter((n, i) => i === 0 || !active.some((m) => m.to === n)),
    );
    const nodes = statuses.map((s): SceneNode => {
      const last = !active.some((m) => m.from === s.name);
      const base = {
        key: key(s.name),
        x: 0,
        y: 0,
        w: 176,
        shape: 'state' as const,
        role: 'data' as const,
        title: s.label,
        ...(last ? { sub: 'дальше хода нет' } : ctx.dev ? { sub: s.name } : {}),
        ...(active.some((m) => m.to === s.name) ? {} : { main: true }),
      };
      return { ...base, h: heightFor(base, ctx.measure, 58) };
    });
    const placed = layered(
      nodes.map((n, i) => ({
        ...n,
        rank: rank.get(statuses[i]?.name ?? '') ?? 0,
      })),
      active.map((m) => ({ from: key(m.from), to: key(m.to) })),
      { gapX: 190, gapY: 120 },
    );
    put(nodes, placed.at);
    const back = (m: (typeof moves)[number]): boolean =>
      (rank.get(m.from) ?? 0) >= (rank.get(m.to) ?? 0);
    // В одной колонке линия обходит состояния, стоящие между концами.
    const bend = (m: (typeof moves)[number]): number => {
      if (rank.get(m.from) !== rank.get(m.to)) return back(m) ? 0.22 : 0.12;
      const between = Math.abs(
        (placed.at.get(key(m.from))?.y ?? 0) -
          (placed.at.get(key(m.to))?.y ?? 0),
      );
      return between > 260 ? 0.42 : 0.3;
    };
    const edges = active.map(
      (m): SceneEdge => ({
        key: `${key(m.from)}>${key(m.to)}`,
        from: key(m.from),
        to: key(m.to),
        role: back(m) ? 'plain' : 'data',
        style: 'bend',
        bend: bend(m),
        arrow: true,
        width: 2,
        label: m.names.join(', '),
      }),
    );
    const name = new Map(statuses.map((s) => [s.name, s.label]));
    return {
      scene: { nodes, edges, bands: [], trace: 'near' },
      brief: {
        lead: `У «${root.label}» ${count(statuses.length, 'состояние', 'состояния', 'состояний')} и ${count(active.length, 'переход', 'перехода', 'переходов')}. Залитое — такое, куда переходом не попадают: с него начинают.`,
        sections: section(
          'Из какого в какое',
          statuses.map((s) => ({
            key: key(s.name),
            text: s.label,
            note:
              active
                .filter((m) => m.from === s.name)
                .map((m) => `→ ${name.get(m.to)}`)
                .join(', ') || 'дальше хода нет',
          })),
          'data',
        ),
        caveats: [
          'Подписи на линиях — имена переходов из кода: русских названий у них в графе нет.',
          'Какая операция делает какой переход, граф не хранит. Кто вообще меняет эти данные — взгляд «Кто меняет».',
        ],
      },
    };
  },
};
