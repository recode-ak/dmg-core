import { NODE } from '../graph/kinds';
import { freeGroups, stateMachine } from '../graph/state-machine';
import type { SceneNode } from '../scene/scene.types';
import { heightFor } from '../scene/text';
import type { Lens } from './lens.types';
import { EMPTY, section } from './lens-kit';
import { rankedScene } from './ranked-scene';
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
          .ofKind(NODE.aggregate)
          .filter((a) => stateMachine(a).moves.length > 0),
      },
    ].filter((x) => x.nodes.length > 0),
  words: 'статус статусы переходы бывает',
  more: true,
  weight: (_, n) => stateMachine(n).moves.length,
  jump: (_, node) =>
    node.kind === NODE.aggregate && stateMachine(node).moves.length > 0
      ? { id: node.id, text: 'Какие бывают состояния' }
      : undefined,
  build(ctx, id) {
    const root = ctx.g.node(id);
    if (!root) return EMPTY;
    const machine = stateMachine(root);
    const { statuses, moves } = machine;
    const groups = freeGroups(machine);
    const together = (m: (typeof moves)[number]): boolean =>
      groups.some((x) => x.includes(m.from) && x.includes(m.to));
    const key = (name: string): string => `state:${id}:${name}`;
    const active = moves.filter((m) => m.from !== m.to);
    const repeats = moves.length > active.length;
    const nodes = statuses.map((s): SceneNode => {
      const first = !active.some((m) => m.to === s.name);
      const last = !active.some((m) => m.from === s.name);
      const note = [
        ctx.dev ? s.name : '',
        first && !last ? 'сюда не ведёт ни один переход' : '',
        last ? 'отсюда переходов нет' : '',
      ].filter(Boolean);
      const base = {
        key: key(s.name),
        x: 0,
        y: 0,
        w: 186,
        shape: 'state' as const,
        role: last ? ('plain' as const) : ('data' as const),
        title: s.label,
        ...(note.length > 0 ? { sub: note.join(' · ') } : {}),
        ...(first && !last ? { main: true } : {}),
      };
      return { ...base, h: heightFor(base, ctx.measure, 58) };
    });
    const scene = rankedScene(
      ctx.measure,
      nodes,
      active
        .filter((m) => !together(m))
        .map((m) => ({
          key: `${key(m.from)}>${key(m.to)}`,
          from: key(m.from),
          to: key(m.to),
          role: 'data' as const,
          width: 2,
          ...(ctx.dev ? { label: m.names.join(', ') } : {}),
        })),
      { flow: 'right', gap: 46, rankGap: 130 },
      groups.map((members, i) => ({
        key: `free:${id}:${i}`,
        title: 'из любого в любое',
        role: 'data' as const,
        members: members.map(key),
      })),
    );
    const name = new Map(statuses.map((s) => [s.name, s.label]));
    return {
      scene: { ...scene, trace: 'near' },
      legend: { data: 'состояние' },
      lines: { solid: { data: 'переход' } },
      brief: {
        lead: `У «${root.label}» ${count(statuses.length, 'состояние', 'состояния', 'состояний')} и ${count(active.length, 'переход', 'перехода', 'переходов')}.${legend(nodes)}`,
        sections: section(
          'Из какого в какое',
          statuses.map((s) => ({
            key: key(s.name),
            text: s.label,
            note:
              moves
                .filter((m) => m.from === s.name)
                .map((m) => {
                  const to = m.to === s.name ? 'то же ещё раз' : name.get(m.to);
                  return `→ ${to}${ctx.dev ? ` (${m.names.join(', ')})` : ''}`;
                })
                .join(', ') || 'отсюда переходов нет',
          })),
          'data',
        ),
        caveats: [
          ctx.dev
            ? 'Подписи на линиях — имена переходов из кода: русских названий у них в графе нет.'
            : 'Переходы без названий: у них есть только имена из кода, они видны в режиме «Для разработчика».',
          ...(repeats
            ? [
                'Повтор того же состояния на рисунке не показан — он в списке выше.',
              ]
            : []),
          'Какое состояние ставится первым и какое действие делает какой переход, на рисунке нет. Кто вообще меняет эти данные — взгляд «Кто меняет».',
        ],
      },
    };
  },
};

/** Что значит цвет — только о том, что на рисунке есть. */
function legend(nodes: readonly SceneNode[]): string {
  const first = nodes.some((n) => n.main)
    ? ' В залитое не ведёт ни один переход.'
    : '';
  const last = nodes.some((n) => n.role === 'plain')
    ? ' Из серого переходов нет.'
    : '';
  return `${first}${last}`;
}
