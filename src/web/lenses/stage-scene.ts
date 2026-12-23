import { audiences } from '../graph/audiences';
import { type StageAct, stageWork } from '../graph/stage-work';
import { uniqueBy } from '../graph/unique-by';
import type { WebNode } from '../graph/web-graph.types';
import { layered } from '../scene/layout';
import type { Band, SceneEdge, SceneNode } from '../scene/scene.types';
import type { LensContext, View } from './lens.types';
import { card, gist, hintOf, item, put, section } from './lens-kit';
import { lookOf } from './words';

/** Крупный план этапа пути: кто здесь, что делает, что от этого меняется и кому что придёт. */
export function stageView(ctx: LensContext, stage: WebNode): View {
  const { g } = ctx;
  const acts = stageWork(g, stage.id);
  const people = audiences(g);
  const who = (stage.props.who ?? []).map((w) => w.label).join(' · ');
  const nodes: SceneNode[] = [
    card(ctx, stage, { main: true, w: 230, sub: who }),
    ...acts.map((a) =>
      card(ctx, a.operation, { w: 262, sub: whereOf(a), wave: 1 }),
    ),
    ...uniqueBy(
      acts.flatMap((a) => a.data.map((d) => d.node)),
      (n) => n.id,
    ).map((n) => card(ctx, n, { w: 250, wave: 2 })),
    ...uniqueBy(
      acts.flatMap((a) => a.notes.map((n) => n.node)),
      (n) => n.id,
    ).map((n) => card(ctx, n, { w: 250, wave: 2, sub: hintOf(g, n, people) })),
  ];
  const edges = acts.flatMap((a): SceneEdge[] => {
    const role = lookOf(g, a.operation).role;
    const line = (from: string, to: string) => ({
      key: `${from}>${to}`,
      from,
      to,
      style: 'side' as const,
      arrow: true,
    });
    return [
      { ...line(stage.id, a.operation.id), role, wave: 1 },
      ...a.data.map((d) => ({
        ...line(a.operation.id, d.node.id),
        role: 'data' as const,
        wave: 2,
        ...(d.soft ? { soft: true } : {}),
      })),
      ...a.notes.map((n) => ({
        ...line(a.operation.id, n.node.id),
        role: 'message' as const,
        wave: 2,
        ...(n.maybe ? { soft: true } : {}),
      })),
    ];
  });
  const { at, columns } = layered(
    nodes.map((n) => ({ ...n, rank: n.wave ?? 0 })),
    edges,
    { gapX: 96, gapY: 14 },
  );
  put(nodes, at);
  const top = Math.min(...nodes.map((n) => n.y - n.h / 2)) - 40;
  const titles = ['Этап', 'Что здесь делают', 'Что изменится и кому придёт'];
  const bands = [...columns].map(
    ([rank, c]): Band => ({
      key: `head:${rank}`,
      kind: 'head',
      x: c.x - c.w / 2,
      y: top,
      w: c.w,
      h: 24,
      title: titles[rank] ?? '',
      role: 'plain',
    }),
  );
  const line = (a: StageAct) =>
    item(
      a.operation,
      [
        whereOf(a),
        a.data.length > 0
          ? `меняет: ${a.data.map((d) => d.node.label).join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join('; '),
    );
  return {
    scene: { nodes, edges, bands, trace: 'path', waves: true },
    brief: {
      lead:
        acts.length > 0
          ? stage.description
          : `${stage.description} Операций на этом этапе граф не называет${stage.props.outside ? ': он идёт вне программы' : ''}.`,
      sections: [
        ...section(
          'Делает человек',
          acts.filter((a) => a.byPerson).map(line),
          'person',
        ),
        ...section(
          'Программа сама',
          acts.filter((a) => !a.byPerson).map(line),
          'program',
        ),
        ...section(
          'Кому что может прийти',
          uniqueBy(
            acts.flatMap((a) => a.notes.map((n) => n.node)),
            (n) => n.id,
          ).map((n) => item(n, gist(n.description))),
          'message',
        ),
      ],
      caveats: [
        'Порядка действий внутри этапа граф не хранит. Одна операция может стоять на нескольких этапах.',
        ...(acts.some((a) => a.notes.some((n) => n.maybe))
          ? [
              'Пунктир к сообщению — бывает не всегда: у события несколько сообщений, условия граф не хранит.',
            ]
          : []),
      ],
    },
  };
}

function whereOf(act: StageAct): string {
  const buttons = [...new Set(act.entries.map((e) => e.control.label))];
  if (buttons.length === 0)
    return act.byPerson ? 'кнопки в графе нет' : 'без человека';
  return `кнопка «${buttons[0]}»${buttons.length > 1 ? ` и ещё ${buttons.length - 1}` : ''}`;
}
