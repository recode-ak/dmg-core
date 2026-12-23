import { processModel, type Transition } from '../graph/process-model';
import { type StageAct, stageWork } from '../graph/stage-work';
import { uniqueBy } from '../graph/unique-by';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import { list } from '../lenses/lens-kit';
import { endKey } from '../lenses/path-lens';
import { count } from '../lenses/words';
import { lightAround, lightEnds } from './shots';
import { arrivals, join, lower, phrase } from './speech';
import type { Tour, TourStep } from './tour.types';

/** Путь этап за этапом: где мы на пути, потом крупно — что здесь делают. */
export function pathTour(g: WebGraph, id: string): Tour | undefined {
  const node = g.node(id);
  const process =
    node?.kind === 'processStage' && node.parent ? node.parent : id;
  const model = processModel(g, process);
  if (!model || model.stages.length === 0) return undefined;
  const { stages, outcomes, transitions } = model;
  const { label, description } = model.process;
  const steps: TourStep[] = [
    {
      lens: 'path',
      subject: process,
      title: label,
      text: `${phrase(description, 120)} ${count(stages.length, 'этап', 'этапа', 'этапов')}, ${count(outcomes.length, 'исход', 'исхода', 'исходов')}.`,
    },
  ];
  for (const [i, stage] of stages.entries()) {
    const title = `${i + 1}. ${stage.label}`;
    const next = stages[i + 1]?.id;
    const forks = transitions.filter(
      (t) => t.from === stage.id && t.to !== next && !t.nested,
    );
    steps.push({
      lens: 'path',
      subject: process,
      title,
      text:
        [
          whoIsHere(stage),
          phrase(stage.description, 150),
          forkWords(forks),
          nestWords(g.targets(stage.id, 'nests')),
        ]
          .filter(Boolean)
          .join(' ') || onwards(stages[i + 1]),
      shoot: (scene) => lightAround(scene, stage.id),
    });
    const acts = stageWork(g, stage.id);
    if (acts.length > 0)
      steps.push({
        lens: 'path',
        subject: stage.id,
        title: `${title}: что здесь делают`,
        text: workWords(g, acts),
      });
  }
  steps.push({
    lens: 'path',
    subject: process,
    title: 'Чем кончается',
    text:
      outcomes.length > 0
        ? `${count(outcomes.length, 'исход', 'исхода', 'исходов')}: ${join(outcomes.map((o) => `«${o.label}»`))}.`
        : 'Исходов у этого пути автор не назвал.',
    shoot: (scene) =>
      lightEnds(
        scene,
        outcomes.map((o) => endKey(process, o.name)),
      ),
  });
  const act = heaviest(stages.flatMap((s) => stageWork(g, s.id)));
  return {
    title: `Путь: ${label}`,
    steps,
    ...(act
      ? {
          next: {
            lens: 'cascade',
            subject: act.id,
            text: `Что будет: «${act.label}»`,
          },
        }
      : {}),
  };
}

function whoIsHere(stage: WebNode): string {
  const who = (stage.props.who ?? []).map((w) => lower(w.label));
  const place = stage.props.outside ? 'Вне программы' : 'Здесь';
  return who.length > 0 ? `${place} — ${join(who)}.` : '';
}

/** Когда об этапе автор ничего не написал. */
function onwards(next: WebNode | undefined): string {
  return next ? `Дальше — «${next.label}».` : 'Это последний этап.';
}

function forkWords(forks: readonly Transition[]): string {
  return forks.length > 1
    ? `Отсюда ${count(forks.length, 'поворот', 'поворота', 'поворотов')}.`
    : '';
}

function nestWords(nested: readonly WebNode[]): string {
  return nested.length > 0
    ? `Внутри этапа идёт ещё путь: ${list(nested)}.`
    : '';
}

function workWords(g: WebGraph, acts: readonly StageAct[]): string {
  const people = acts.filter((a) => a.byPerson).map((a) => a.operation);
  const program = acts.length - people.length;
  const data = uniqueBy(
    acts.flatMap((a) => a.data.filter((d) => !d.soft).map((d) => d.node)),
    (n) => n.id,
  );
  const notes = uniqueBy(
    acts.flatMap((a) => a.notes.map((n) => n.node)),
    (n) => n.id,
  );
  return [
    people.length > 0 ? `Человек может: ${list(people, 2)}.` : '',
    program > 0
      ? `${people.length > 0 ? 'Программа сама — ещё' : 'Программа сама —'} ${count(program, 'действие', 'действия', 'действий')}.`
      : '',
    data.length > 0 ? `Изменится ${list(data)}.` : '',
    arrivals(g, notes),
  ]
    .filter(Boolean)
    .join(' ');
}

/** Действие человека, за которым следует больше всего. */
function heaviest(acts: readonly StageAct[]): WebNode | undefined {
  return acts
    .filter((a) => a.entries.length > 0)
    .map((a) => ({ op: a.operation, n: a.notes.length + a.data.length }))
    .sort((a, b) => b.n - a.n)[0]?.op;
}
