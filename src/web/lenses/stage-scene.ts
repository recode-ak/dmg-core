import { audiences } from '../graph/audiences';
import { isUsed } from '../graph/entries';
import { processModel, staysOf } from '../graph/process-model';
import {
  type StageAct,
  type StageEffect,
  stageWork,
} from '../graph/stage-work';
import { uniqueBy } from '../graph/unique-by';
import type { WebNode } from '../graph/web-graph.types';
import { layered } from '../scene/layout';
import type {
  Band,
  BriefItem,
  SceneEdge,
  SceneNode,
} from '../scene/scene.types';
import type { LensContext, View } from './lens.types';
import {
  buttonWords,
  card,
  gist,
  hintOf,
  item,
  put,
  section,
  whoWords,
} from './lens-kit';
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
      card(ctx, a.operation, { w: 262, sub: whereOf(ctx, a, 1), wave: 1 }),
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
        whereOf(ctx, a),
        a.data.length > 0 ? `меняет: ${a.data.map(effect).join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('; '),
    );
  return {
    scene: { nodes, edges, bands, trace: 'path', waves: true },
    lines: {
      solid: { person: 'делает человек', program: 'делает программа' },
      soft: { data: 'может и не измениться' },
    },
    brief: {
      lead:
        acts.length > 0
          ? stage.description
          : `${stage.description} ${stage.props.outside ? 'Этап идёт вне программы' : 'Что здесь делают в программе, не описано'}.`,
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
        ...section('Другой путь внутри этапа', staysAt(ctx, stage)),
        ...section(
          'Кому что может прийти',
          uniqueBy(
            acts.flatMap((a) => a.notes),
            (n) => n.node.id,
          ).map(({ node, via }) =>
            item(
              node,
              [gist(node.description), via ? `Через «${via.label}»` : '']
                .filter(Boolean)
                .join('. '),
            ),
          ),
          'message',
        ),
      ],
      caveats: [
        'Порядок того, что происходит внутри этапа, на рисунке не показан. Одно действие может стоять на нескольких этапах.',
        ...(acts.some((a) => a.notes.some((n) => n.maybe))
          ? [
              'Пунктир к сообщению — бывает не всегда: событий или сообщений о них несколько, а условие — в описании.',
            ]
          : []),
      ],
    },
  };
}

/** Кто и чем: «ментор потока · кнопка «Принять заявку»». */
function whereOf(ctx: LensContext, act: StageAct, roles?: number): string {
  if (!act.byPerson) return 'без человека';
  const free = !isUsed(ctx.g, act.operation.id);
  return [
    whoWords(act.operation, roles),
    free ? 'без кнопки' : buttonWords(act.entries),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** «Задача» либо «Задача (через «Открыть задачи»)»: что следует не само, а через вызов. */
function effect({ node, via }: StageEffect): string {
  return via ? `${node.label} (через «${via.label}»)` : node.label;
}

/** Другой путь внутри этапа, чей исход этап не меняет. */
function staysAt(ctx: LensContext, stage: WebNode): BriefItem[] {
  const model = stage.parent && processModel(ctx.g, stage.parent);
  const stays = model ? staysOf(model).get(stage.id) : undefined;
  return (stays ?? []).map(({ nested, when }) =>
    item(
      nested,
      `кончится так — путь остаётся на этом этапе: ${when.join(', ')}`,
    ),
  );
}
