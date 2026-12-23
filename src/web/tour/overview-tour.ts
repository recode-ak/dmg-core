import { audiences } from '../graph/audiences';
import { changers } from '../graph/changers';
import type { WebGraph } from '../graph/web-graph';
import { changesLens } from '../lenses/changes-lens';
import { list } from '../lenses/lens-kit';
import { defaultSubject, lensesFor } from '../lenses/lenses';
import { recipientKey } from '../lenses/recipients-scene';
import { count } from '../lenses/words';
import { lightAround, lightOn } from './shots';
import { join, lower } from './speech';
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
  const stories = sections.reduce((sum, s) => sum + s.stories.length, 0);
  const kinds = count(
    g.ofKind('aggregate').length,
    'вид данных',
    'вида данных',
    'видов данных',
  );
  const operations = count(
    g.ofKind('useCase').length,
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
          ? `По краям — что может человек: ${count(sections.length, 'раздел', 'раздела', 'разделов')}, ${count(stories, 'сценарий', 'сценария', 'сценариев')}. В середине — что программа хранит: ${kinds}.`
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

function dataSteps(g: WebGraph): TourStep[] {
  const id = defaultSubject(g, changesLens);
  const node = g.node(id);
  if (!node) return [];
  const { people, program } = changers(g, id);
  const steps: TourStep[] = [
    {
      lens: 'map',
      subject: '',
      title: `Чаще всего меняется «${node.label}»`,
      text: `Сюда сходится больше всего действий: ${people.length + program.length}. Посмотрим, чьих.`,
      shoot: (scene) => lightAround(scene, id),
    },
  ];
  const half = (
    side: -1 | 1,
    title: string,
    who: typeof people,
    text: string,
  ): void => {
    if (who.length === 0) return;
    steps.push({
      lens: 'changes',
      subject: id,
      title,
      text,
      shoot: (scene) => {
        const core = scene.nodes.find((n) => n.key === id)?.x ?? 0;
        const mine = scene.nodes.filter((n) => Math.sign(n.x - core) === side);
        return lightOn(scene, [id, ...mine.map((n) => n.key)]);
      },
    });
  };
  half(
    -1,
    `Люди меняют «${node.label}»`,
    people,
    `${count(people.length, 'способ', 'способа', 'способов')}: ${list(people.map((c) => c.operation))}.`,
  );
  half(
    1,
    'А это программа делает сама',
    program,
    `Без человека — ${count(program.length, 'способ', 'способа', 'способов')}: ${list(program.map((c) => c.operation))}.`,
  );
  return steps;
}

function messageSteps(g: WebGraph): TourStep[] {
  const people = audiences(g);
  const top = people[0];
  const total = g.ofKind('notification').length;
  if (!top) return [];
  return [
    {
      lens: 'messages',
      subject: '',
      title: 'Кому программа пишет',
      text: `${count(total, 'сообщение', 'сообщения', 'сообщений')}: ${join(people.slice(0, 5).map((a) => lower(a.label)))}. По бокам — что и когда приходит.`,
      shoot: () => ({
        frame: new Set(people.slice(0, 5).map((a) => recipientKey(a))),
      }),
    },
    {
      lens: 'messages',
      subject: '',
      title: `Больше всего — ${lower(top.label)}`,
      text: `${count(top.notifications.length, 'сообщение', 'сообщения', 'сообщений')}: ${list(top.notifications)}.`,
      shoot: (scene) => lightAround(scene, recipientKey(top)),
    },
  ];
}
