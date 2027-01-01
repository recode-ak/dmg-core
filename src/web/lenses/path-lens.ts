import { NODE } from '../graph/kinds';
import {
  type ProcessModel,
  processModel,
  staysOf,
} from '../graph/process-model';
import type { WebNode } from '../graph/web-graph.types';
import type { BriefItem } from '../scene/scene.types';
import type { Lens } from './lens.types';
import { EMPTY, section } from './lens-kit';
import { pathScene, stepWords } from './path-scene';
import { stageTitle, type Turn, type Turns, turnsOf } from './path-turns';
import { stageView } from './stage-scene';
import { count } from './words';

export const pathLens: Lens = {
  id: 'path',
  tab: 'Путь',
  question: 'Как проходит:',
  subjects: (g) =>
    [
      { title: 'Пути людей', nodes: g.ofKind(NODE.process) },
      ...g.ofKind(NODE.process).map((p) => ({
        title: `Этапы: ${p.label}`,
        nodes: processModel(g, p.id)?.stages ?? [],
      })),
    ].filter((x) => x.nodes.length > 0),
  weight: (_, n) => (n.props.stages ?? []).length,
  jump(_, node) {
    if (node.kind === NODE.process)
      return { id: node.id, text: 'Показать этот путь' };
    return node.kind === NODE.stage
      ? { id: node.id, text: 'Что происходит на этапе' }
      : undefined;
  },
  build(ctx, id) {
    const node = ctx.g.node(id);
    if (node?.kind === NODE.stage) return stageView(ctx, node);
    const model = processModel(ctx.g, id);
    if (!model) return EMPTY;
    const turns = turnsOf(model);
    const { stages, outcomes, process } = model;
    return {
      scene: pathScene(ctx, model, turns),
      lines: {
        solid: {
          person: 'основной ход',
          data: 'поворот',
          plain: 'условие поворота',
        },
        soft: { plain: 'свой путь внутри этапа' },
      },
      brief: {
        lead: `${process.description} ${count(stages.length, 'этап', 'этапа', 'этапов')}, ${count(outcomes.length, 'исход', 'исхода', 'исходов')}. Вниз — основной ход, вправо — уход вперёд или конец, влево — возврат.`.trim(),
        sections: [
          ...section('Где можно свернуть', exitLines(model, turns)),
          ...section('Другой путь внутри этапа', stayLines(model, turns)),
        ],
        caveats: [
          'Условия переходов — словами автора. Как часто бывает каждый и какая кнопка к нему ведёт, на рисунке нет.',
          'Двойной щелчок по этапу — что на нём происходит: кто что делает и кому что придёт.',
        ],
      },
    };
  },
};

/** Этапы, с которых сворачивают, — с теми же поворотами, что на рисунке. */
function exitLines(model: ProcessModel, turns: Turns): BriefItem[] {
  const { stages, outcomes } = model;
  const name = (stage: WebNode | undefined): string =>
    stage ? `«${stage.label}»` : '';
  const goal = ({ step, self }: Turn): string =>
    self
      ? 'остаётся здесь'
      : step.to
        ? name(stages.find((s) => s.id === step.to))
        : `конец: «${outcomes.find((o) => o.name === step.outcome)?.label ?? step.outcome ?? 'не назван'}»`;
  return stages.flatMap((stage) => {
    const mine = turns.turns.filter((t) => t.step.from === stage.id);
    const note = mine.map((t) => `${stepWords(t.step)} → ${goal(t)}`);
    return mine.length > 0
      ? [
          {
            key: stage.id,
            text: stageTitle(turns, stage),
            note: note.join('; '),
          },
        ]
      : [];
  });
}

/** Вложенный путь, после которого человек остаётся на том же этапе. */
function stayLines(model: ProcessModel, turns: Turns): BriefItem[] {
  const stays = staysOf(model);
  return model.stages.flatMap((stage) =>
    (stays.get(stage.id) ?? []).map(({ nested, when }) => ({
      key: stage.id,
      text: stageTitle(turns, stage),
      note: `«${nested.label}» кончится так — путь остаётся на этом этапе: ${when.map((w) => `«${w}»`).join(', ')}`,
    })),
  );
}
