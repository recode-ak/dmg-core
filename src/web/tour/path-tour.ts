import { EDGE, NODE } from '../graph/kinds';
import { processModel } from '../graph/process-model';
import { type StageAct, stageWork } from '../graph/stage-work';
import { uniqueBy } from '../graph/unique-by';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import { list } from '../lenses/lens-kit';
import { endKey, stepWords } from '../lenses/path-scene';
import { stageTitle, type Turn, turnsOf } from '../lenses/path-turns';
import { count } from '../lenses/words';
import { lightEnds, lightNear } from './shots';
import { actsWords, arrivals, join, lower, NAMED, phrase } from './speech';
import type { Tour, TourStep } from './tour.types';

/** Фраза шага — две строки на экране 1440. */
const ROOM = 250;

/**
 * Путь этап за этапом: где мы, кто здесь, что делают и куда сворачивают.
 * Крупно — только самый насыщенный этап.
 */
export function pathTour(g: WebGraph, id: string): Tour | undefined {
  const node = g.node(id);
  const process = node?.kind === NODE.stage && node.parent ? node.parent : id;
  const model = processModel(g, process);
  if (!model || model.stages.length === 0) return undefined;
  const { stages, outcomes } = model;
  const turns = turnsOf(model);
  const { label, description } = model.process;
  const steps: TourStep[] = [
    {
      lens: 'path',
      subject: process,
      title: label,
      text: `${phrase(description, 120)} ${count(stages.length, 'этап', 'этапа', 'этапов')}, ${count(outcomes.length, 'исход', 'исхода', 'исходов')}.`,
    },
  ];
  const works = new Map(stages.map((s) => [s.id, stageWork(g, s.id)]));
  const workOf = (s: WebNode): readonly StageAct[] => works.get(s.id) ?? [];
  // Крупно — этап, где людям есть что делать.
  const hands = (s: WebNode): number =>
    workOf(s).filter((a) => a.byPerson).length;
  const busiest = [...stages].sort((a, b) => hands(b) - hands(a))[0];
  let company = '';
  for (const [i, stage] of [...turns.main, ...turns.aside].entries()) {
    const isAside = turns.aside.includes(stage);
    const title = isAside
      ? `В стороне — «${stage.label}»`
      : stageTitle(turns, stage);
    const mine = turns.turns.filter((t) => t.step.from === stage.id);
    // О тех же людях второй раз подряд не говорим.
    const who = companyOf(stage);
    const isSame = who === company;
    company = who;
    const words = [
      isSame ? '' : whoIsHere(stage),
      phrase(stage.description, 100),
      actsWords(handsOf(workOf(stage))),
    ].filter(Boolean);
    words.push(turnWords(mine, ROOM - words.join(' ').length));
    const nest = nestWords(g.targets(stage.id, EDGE.nests));
    // Вложенный путь есть и на рисунке: не помещается — не говорим.
    if (words.join(' ').length + nest.length < ROOM) words.push(nest);
    steps.push({
      lens: 'path',
      subject: process,
      title,
      text: words.filter(Boolean).join(' ') || onwards(turns.main[i + 1]),
      shoot: (scene) => lightNear(scene, stage.id),
    });
    const acts = workOf(stage);
    if (stage === busiest && acts.length > 0)
      steps.push({
        lens: 'path',
        subject: stage.id,
        title: `«${stage.label}» крупно`,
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
  const act = heaviest(stages.flatMap(workOf));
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

/** Кто на этапе — без порядка, в котором их назвал автор. */
function companyOf(stage: WebNode): string {
  const who = (stage.props.who ?? []).map((w) => w.label).sort();
  return [stage.props.outside ? 'вне' : '', ...who].join('|');
}

function whoIsHere(stage: WebNode): string {
  const who = (stage.props.who ?? []).map((w) => lower(w.label));
  const place = stage.props.outside ? 'Вне программы' : 'Здесь';
  return who.length > 0 ? `${place} — ${join(who)}.` : '';
}

/** Что на этапе делает человек. */
function handsOf(acts: readonly StageAct[]): WebNode[] {
  return acts.filter((a) => a.byPerson).map((a) => a.operation);
}

/** Когда об этапе автор ничего не написал. */
function onwards(next: WebNode | undefined): string {
  return next ? `Дальше — «${next.label}».` : 'Это последний этап.';
}

function turnWords(turns: readonly Turn[], room: number): string {
  if (turns.length === 0) return '';
  // До четырёх называем все; больше — сколько зал успеет прочесть.
  const isFew = turns.length <= NAMED;
  const names: string[] = [];
  for (const { step } of turns) {
    const name = stepWords(step);
    const said = [...names, name].join('; ').length;
    if (!isFew && names.length > 0 && said > Math.min(75, room - 25)) break;
    names.push(name);
  }
  const rest = turns.length - names.length;
  return `Отсюда ${count(turns.length, 'поворот', 'поворота', 'поворотов')}: ${names.join('; ')}${rest > 0 ? ` и ещё ${rest}` : ''}.`;
}

function nestWords(nested: readonly WebNode[]): string {
  return nested.length > 0 ? `Внутри — ещё путь: ${list(nested)}.` : '';
}

function workWords(g: WebGraph, acts: readonly StageAct[]): string {
  const people = handsOf(acts);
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
    actsWords(people, 'Человек может'),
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
