import { audiences, NO_AUDIENCE } from '../graph/audiences';
import { isCommand, NODE } from '../graph/kinds';
import { countStories, offWords, omittedStories } from '../graph/stories';
import type { WebGraph } from '../graph/web-graph';
import { changesLens } from '../lenses/changes-lens';
import { list } from '../lenses/lens-kit';
import { defaultSubject, lensesFor } from '../lenses/lenses';
import { recipientKey } from '../lenses/recipients-scene';
import { count } from '../lenses/words';
import { messageWords, waysWords } from './lens-tours';
import { lightAround } from './shots';
import { addressees, lower } from './speech';
import type { Tour, TourStep } from './tour.types';

/** Обзор: из чего состоит, что меняют люди, что делает программа, кому пишет, какие пути. */
export function overviewTour(g: WebGraph): Tour {
  const has = new Map(lensesFor(g).map((lens) => [lens.id, lens]));
  const app = g.ofKind(NODE.app)[0]?.label ?? g.doc.app.name;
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
      text: `${count(g.ofKind(NODE.process).length, 'путь', 'пути', 'путей')}: ${list(g.ofKind(NODE.process), 5)}. На рисунке — «${path.label}»: вниз — основной ход, вбок — повороты.`,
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
  // Сценарий, не включённый в приложение, человеку недоступен.
  const omitted = omittedStories(g);
  const sections = g
    .ofKind(NODE.uiModule)
    .map((node) => {
      const stories = g.children(node.id, NODE.story);
      return { node, stories, live: stories.filter((s) => !omitted.has(s.id)) };
    })
    .filter((s) => s.stories.length > 0)
    .sort((a, b) => b.live.length - a.live.length);
  const all = sections.flatMap((s) => s.stories);
  const { live, off } = countStories(all, omitted);
  const kinds = count(
    g.ofKind(NODE.aggregate).length,
    'вид данных',
    'вида данных',
    'видов данных',
  );
  const operations = count(
    g
      .ofKind(NODE.module)
      .flatMap((m) => g.children(m.id))
      .filter(
        (n) =>
          isCommand(n) || n.kind === NODE.job || n.kind === NODE.eventReaction,
      ).length,
    'действие',
    'действия',
    'действий',
  );
  const steps: TourStep[] = [
    {
      lens: 'map',
      subject: '',
      title: app,
      text:
        sections.length > 0
          ? `По краям — что может человек: ${count(sections.length, 'UI-модуль', 'UI-модуля', 'UI-модулей')}, ${count(live, 'сценарий', 'сценария', 'сценариев')}${offWords(off)}. В середине — что программа хранит: ${kinds}.`
          : `${count(g.ofKind(NODE.module).length, 'API-модуль', 'API-модуля', 'API-модулей')}, ${operations}. В середине — что программа хранит: ${kinds}.`,
    },
  ];
  const big = sections[0];
  if (big && sections.length > 1)
    steps.push({
      lens: 'map',
      subject: '',
      title: `Самый большой UI-модуль — «${big.node.label}»`,
      text: `${count(big.live.length, 'сценарий', 'сценария', 'сценариев')}: ${list(big.live)}. Линии ведут к тому, что они меняют.`,
      shoot: (scene) => lightAround(scene, `box:${big.node.id}`),
    });
  return steps;
}

/** Один шаг о данных, до которых ведёт больше всего способов. */
function dataSteps(g: WebGraph): TourStep[] {
  const id = defaultSubject(g, changesLens);
  const node = g.node(id);
  if (!node) return [];
  return [
    {
      lens: 'changes',
      subject: id,
      title: `Больше всего способов изменить — «${node.label}»`,
      text: waysWords(g, id),
    },
  ];
}

function messageSteps(g: WebGraph): TourStep[] {
  const everyone = audiences(g);
  const people = everyone.filter((a) => a.key !== NO_AUDIENCE);
  const top = people[0];
  if (!top) return [];
  return [
    {
      lens: 'messages',
      subject: '',
      title: 'Кому программа пишет',
      text: `${messageWords(g)}. Кому: ${addressees(people.map((a) => a.label))}. Больше всего — ${lower(top.label)}: ${list(top.notifications)}.`,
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
