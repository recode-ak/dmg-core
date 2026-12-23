import { audiences, NO_AUDIENCE } from '../graph/audiences';
import { type Changer, changers } from '../graph/changers';
import { isCommand } from '../graph/kinds';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import { changesLens } from '../lenses/changes-lens';
import { list } from '../lenses/lens-kit';
import { defaultSubject, lensesFor } from '../lenses/lenses';
import { recipientKey } from '../lenses/recipients-scene';
import { count } from '../lenses/words';
import { lightAround } from './shots';
import { addressees, lower } from './speech';
import type { Tour, TourStep } from './tour.types';

/** Обзор: из чего состоит, что меняют люди, что делает программа, кому пишет, какие пути. */
export function overviewTour(g: WebGraph): Tour {
  const has = new Map(lensesFor(g).map((lens) => [lens.id, lens]));
  const app = g.ofKind('app')[0]?.label ?? g.doc.app.name;
  const pathLens = has.get('path');
  const path = pathLens && g.node(defaultSubject(g, pathLens));
  const steps: TourStep[] = [
    ...partsSteps(g, app),
    ...(has.has('changes') ? dataSteps(g) : []),
    ...(has.has('messages') ? messageSteps(g) : []),
  ];
  if (path)
    steps.push({
      lens: 'path',
      subject: path.id,
      title: 'Какими путями идут люди',
      text: `${count(g.ofKind('process').length, 'путь', 'пути', 'путей')}: ${list(g.ofKind('process'), 5)}. На рисунке — «${path.label}»: вниз — основной ход, вбок — повороты.`,
    });
  return {
    title: 'Обзор',
    steps,
    ...(path
      ? {
          next: {
            lens: 'path',
            subject: path.id,
            text: `Пройти «${path.label}» по этапам`,
          },
        }
      : {}),
  };
}

function partsSteps(g: WebGraph, app: string): TourStep[] {
  const sections = g
    .ofKind('uiModule')
    .map((m) => ({ node: m, stories: g.children(m.id, 'story') }))
    .filter((s) => s.stories.length > 0)
    .sort((a, b) => b.stories.length - a.stories.length);
  // Сценарий, не включённый в приложение, человеку недоступен.
  const omitted = new Set(
    g.doc.edges.filter((e) => e.kind === 'omits').map((e) => e.to),
  );
  const all = sections.flatMap((s) => s.stories);
  const live = all.filter((s) => !omitted.has(s.id)).length;
  const off = all.length - live;
  const kinds = count(
    g.ofKind('aggregate').length,
    'вид данных',
    'вида данных',
    'видов данных',
  );
  const operations = count(
    g
      .ofKind('module')
      .flatMap((m) => g.children(m.id))
      .filter(
        (n) => isCommand(n) || n.kind === 'job' || n.kind === 'eventReaction',
      ).length,
    'операция',
    'операции',
    'операций',
  );
  const steps: TourStep[] = [
    {
      lens: 'map',
      subject: '',
      title: app,
      text:
        sections.length > 0
          ? `По краям — что может человек: ${count(sections.length, 'раздел', 'раздела', 'разделов')}, ${count(live, 'сценарий', 'сценария', 'сценариев')}${off > 0 ? ` (ещё ${off} в приложение не включены)` : ''}. В середине — что программа хранит: ${kinds}.`
          : `${count(g.ofKind('module').length, 'часть', 'части', 'частей')}, ${operations}. В середине — что программа хранит: ${kinds}.`,
    },
  ];
  const big = sections[0];
  if (big && sections.length > 1)
    steps.push({
      lens: 'map',
      subject: '',
      title: `Самый большой раздел — «${big.node.label}»`,
      text: `${count(big.stories.length, 'сценарий', 'сценария', 'сценариев')}: ${list(big.stories)}. Линии ведут к тому, что они меняют.`,
      shoot: (scene) => lightAround(scene, `box:${big.node.id}`),
    });
  return steps;
}

/** Один шаг о данных, до которых ведёт больше всего способов. */
function dataSteps(g: WebGraph): TourStep[] {
  const id = defaultSubject(g, changesLens);
  const node = g.node(id);
  if (!node) return [];
  const { people, program } = changers(g, id);
  const ways = (all: readonly Changer[]): WebNode[] =>
    all
      .filter((c) => c.mode !== 'scans')
      .sort((a, b) => pressed(b) - pressed(a))
      .map((c) => c.operation);
  const say = (who: string, all: readonly WebNode[]): string =>
    all.length > 0
      ? `${who} — ${count(all.length, 'способ', 'способа', 'способов')}: ${list(all)}.`
      : '';
  return [
    {
      lens: 'changes',
      subject: id,
      title: `Больше всего способов изменить — «${node.label}»`,
      text:
        [say('Люди', ways(people)), say('Программа сама', ways(program))]
          .filter(Boolean)
          .join(' ') || 'Что именно меняется, граф не говорит.',
    },
  ];
}

/** Действие с настоящей кнопкой понятнее залу — оно в примерах первым. */
function pressed({ entries }: Changer): number {
  return entries.filter((e) => e.via !== 'signal').length > 0 ? 1 : 0;
}

function messageSteps(g: WebGraph): TourStep[] {
  const everyone = audiences(g);
  const people = everyone.filter((a) => a.key !== NO_AUDIENCE);
  const top = people[0];
  const total = g.ofKind('notification').length;
  if (!top) return [];
  return [
    {
      lens: 'messages',
      subject: '',
      title: 'Кому программа пишет',
      text: `${count(total, 'сообщение', 'сообщения', 'сообщений')}: ${addressees(people.map((a) => a.label))}. Больше всего — ${lower(top.label)}: ${list(top.notifications)}.`,
      shoot: (scene) => {
        const { lit, fresh } = lightAround(scene, recipientKey(top));
        if (!lit || !fresh) return {};
        // Имена всех получателей на свету, сообщения — у первого.
        const nodes = new Set([...lit.nodes, ...everyone.map(recipientKey)]);
        return { lit: { ...lit, nodes }, fresh };
      },
    },
  ];
}
