/** Рассказы вкладок: сцена целиком, потом по частям — те же узлы, что на рисунке. */
import { audiences } from '../graph/audiences';
import { type Changer, changers } from '../graph/changers';
import { NODE } from '../graph/kinds';
import { uniqueBy } from '../graph/unique-by';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import { list } from '../lenses/lens-kit';
import { totalWords } from '../lenses/messages-lens';
import { recipientKey } from '../lenses/recipients-scene';
import { type RoleFacts, roleFacts } from '../lenses/rights-lens';
import { type HourFacts, hourFacts } from '../lenses/schedule-lens';
import { count } from '../lenses/words';
import type { Scene } from '../scene/scene.types';
import { lightAround, lightEnds } from './shots';
import { actsWords, addressees, join, lower, phrase, upper } from './speech';
import type { Shot, Tour, TourLink, TourStep } from './tour.types';

/** Больше частей зал не досмотрит: хвост — одним шагом. */
const PARTS = 5;

interface Part {
  readonly title: string;
  readonly text: string;
  shoot(scene: Scene): Shot;
}

interface Story {
  readonly lens: string;
  readonly subject?: string;
  readonly title: string;
  /** Первый шаг: вся сцена. */
  readonly whole: Pick<TourStep, 'title' | 'text'>;
  readonly parts: readonly Part[];
  /** Части, которым своего шага не хватило, — одним. */
  rest?(tail: number): Part;
  readonly next?: TourLink | undefined;
}

function tell(story: Story): Tour {
  const { lens, subject = '', title, whole, parts, rest, next } = story;
  const shown =
    rest && parts.length > PARTS
      ? [...parts.slice(0, PARTS - 1), rest(PARTS - 1)]
      : parts;
  return {
    title,
    steps: [whole, ...shown].map((step) => ({ lens, subject, ...step })),
    ...(next ? { next } : {}),
  };
}

const actions = (n: number): string =>
  count(n, 'действие', 'действия', 'действий');
const messages = (n: number): string =>
  count(n, 'сообщение', 'сообщения', 'сообщений');
const ways = (n: number): string => count(n, 'способ', 'способа', 'способов');

/** «Люди — 19 способов: … Программа сама — 2: … Ещё 1 проверка только просматривает.» */
export function waysWords(g: WebGraph, id: string): string {
  const { people, program, viewers } = changers(g, id);
  const say = (who: string, all: readonly Changer[]): string =>
    all.length > 0
      ? `${who} — ${ways(all.length)}: ${list(pressedFirst(all))}.`
      : '';
  return [
    say('Люди', people),
    say('Программа сама', program),
    viewers.length > 0 ? `${viewing(viewers.length)}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function viewing(n: number): string {
  return `Ещё ${count(n, 'проверка', 'проверки', 'проверок')} по расписанию только ${n % 10 === 1 && n % 100 !== 11 ? 'просматривает' : 'просматривают'}`;
}

/** Действие с настоящей кнопкой понятнее залу — оно в примерах первым. */
function pressedFirst(all: readonly Changer[]): WebNode[] {
  const pressed = ({ entries }: Changer): number =>
    entries.some((e) => e.via !== 'signal') ? 1 : 0;
  return [...all]
    .sort((a, b) => pressed(b) - pressed(a))
    .map((c) => c.operation);
}

/** Кто меняет: люди, программа сама, кто только просматривает. */
export function changesTour(g: WebGraph, id: string): Tour | undefined {
  const node = g.node(id);
  if (!node) return undefined;
  const { people, program, viewers } = changers(g, id);
  const part = (
    title: string,
    text: string,
    all: readonly Changer[],
  ): Part[] =>
    all.length > 0
      ? [
          {
            title,
            text,
            shoot: (scene) =>
              lightEnds(
                scene,
                all.map((c) => c.operation.id),
              ),
          },
        ]
      : [];
  const hands = pressedFirst(people);
  const top = hands[0];
  const sides = [
    people.length > 0 ? `люди — ${ways(people.length)}` : '',
    program.length > 0 ? `программа сама — ${ways(program.length)}` : '',
  ].filter(Boolean);
  return tell({
    lens: 'changes',
    subject: id,
    title: `Кто меняет: ${node.label}`,
    whole: {
      title: `Кто и как меняет «${node.label}»`,
      text: [
        phrase(node.description, 120),
        sides.length > 0
          ? `Меняют: ${sides.join(', ')}.`
          : 'Напрямую никто не меняет.',
        viewers.length > 0 ? `${viewing(viewers.length)}.` : '',
      ]
        .filter(Boolean)
        .join(' '),
    },
    parts: [
      ...part(
        `Люди — ${ways(people.length)}`,
        actsWords(hands, 'Человек может'),
        people,
      ),
      ...part(
        `Программа сама — ${ways(program.length)}`,
        `Без человека: ${list(
          program.map((c) => c.operation),
          4,
        )}.`,
        program,
      ),
      ...part(
        'Только просматривает',
        `По расписанию: ${list(
          viewers.map((c) => c.operation),
          4,
        )}. Пунктир — потому что меняет ли заодно, видно только из описания.`,
        viewers,
      ),
    ],
    next: top && {
      lens: 'cascade',
      subject: top.id,
      text: `Что будет: «${top.label}»`,
    },
  });
}

/** Сколько сообщений — теми же словами, что на панели. */
export function messageWords(g: WebGraph): string {
  return totalWords(audiences(g), g.ofKind(NODE.notification).length);
}

/** Сообщения по получателям, начиная с самых частых. */
export function messagesTour(g: WebGraph): Tour {
  const people = audiences(g);
  return tell({
    lens: 'messages',
    title: 'Сообщения',
    whole: {
      title: 'Кому программа пишет',
      text: `${messageWords(g)}. Заголовок — кому, под ним — что приходит и когда.`,
    },
    parts: people.map((a) => {
      return {
        title: `${a.label} — ${messages(a.notifications.length)}`,
        text: noteWords(a.notifications),
        shoot: (scene) => lightAround(scene, recipientKey(a)),
      };
    }),
    rest: (from) => {
      const tail = people.slice(from);
      return {
        title: 'И остальным',
        text: `${upper(join(tail.map((a) => `${lower(a.label)} — ${a.notifications.length}`)))}.`,
        shoot: (scene) => lightEnds(scene, tail.map(recipientKey)),
      };
    },
    next: tabNext(g, 'schedule'),
  });
}

/** Длиннее этого описание вслух не читают. */
const SAID = 150;

/** Одно сообщение — словами описания, остальные — названиями; одинаковые названия — раз. */
function noteWords(notes: readonly WebNode[]): string {
  const first = notes.find((n) => {
    const said = phrase(n.description, SAID);
    // Обрезанная фраза — не пример.
    return said !== '' && said.length <= SAID && n.description.startsWith(said);
  });
  const rest = uniqueBy(
    notes.filter((n) => n !== first && n.label !== first?.label),
    (n) => n.label,
  );
  const more =
    rest.length > 0 ? `${first ? 'Ещё: ' : ''}${list(rest, 4)}.` : '';
  return [
    first ? `«${first.label}»: ${lower(phrase(first.description, SAID))}` : '',
    more,
  ]
    .filter(Boolean)
    .join(' ');
}

/** Права по ролям: что можно и что — только ей. */
export function rightsTour(g: WebGraph): Tour {
  const roles = [...roleFacts(g)].sort(
    (a, b) => b.operations.length - a.operations.length,
  );
  const total = new Set(roles.flatMap((r) => r.operations)).size;
  return tell({
    lens: 'rights',
    title: 'Кому что можно',
    whole: {
      title: 'Кому что разрешено',
      text: `${actions(total)}, ${count(roles.length, 'роль', 'роли', 'ролей')}. Роли — в середине, линия ведёт к тому, что можно.`,
    },
    parts: roles.map((r) => ({
      title: `${r.role} — ${actions(r.operations.length)}`,
      text: roleWords(r),
      shoot: (scene) => lightAround(scene, r.key),
    })),
    rest: (from) => {
      const tail = roles.slice(from);
      return {
        title: 'И остальные',
        text: `${upper(join(tail.map((r) => `${lower(r.role)} — ${r.operations.length}`)))}.`,
        shoot: (scene) =>
          lightEnds(
            scene,
            tail.map((r) => r.key),
          ),
      };
    },
  });
}

function roleWords({ operations, alone, kind }: RoleFacts): string {
  if (kind === 'open')
    return `Можно: ${list(operations, 4)}. Особой роли для этого не нужно.`;
  if (kind === 'unnamed')
    return `${list(operations, 4)}. Кому это можно, в правиле не названо.`;
  if (alone.length === operations.length)
    return `Можно только этой роли: ${list(alone, 4)}.`;
  const shared = operations.filter((op) => !alone.includes(op));
  return [
    alone.length > 0
      ? `Только этой роли — ${alone.length}: ${list(alone)}.`
      : '',
    `Вместе с другими — ${shared.length}: ${list(shared)}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** Расписание по часам: что проверяет, что может случиться, кому придёт. */
export function scheduleTour(g: WebGraph): Tour {
  const hours = hourFacts(g);
  const jobs = hours.reduce((n, h) => n + h.jobs.length, 0);
  return tell({
    lens: 'schedule',
    title: 'По расписанию',
    whole: {
      title: 'Что программа делает сама по часам',
      text: `${checks(jobs)} без участия человека. Слева направо: когда — что проверяет — что может случиться — кому придёт.`,
    },
    parts: hours.map((h) => ({
      title: `${h.when} — ${checks(h.jobs.length)}`,
      text: hourWords(h),
      shoot: (scene) => lightAround(scene, h.lane),
    })),
    rest: (from) => {
      const tail = hours.slice(from);
      return {
        title: 'И в другое время',
        text: `${upper(join(tail.map((h) => `${lower(h.when)} — ${h.jobs.length}`)))}.`,
        shoot: (scene) =>
          lightEnds(
            scene,
            tail.map((h) => h.lane),
          ),
      };
    },
    next: tabNext(g, 'rights'),
  });
}

function checks(n: number): string {
  return count(n, 'проверка', 'проверки', 'проверок');
}

function hourWords({ jobs, outcomes, people, reactions }: HourFacts): string {
  // Час, полный дел, — с одним примером меньше: подпись держится в трёх строках.
  const named = jobs.length + outcomes.length > 10 ? 2 : 3;
  return [
    `${list(jobs, named)}.`,
    outcomes.length > 0 ? `Может случиться: ${list(outcomes, named)}.` : '',
    people.length > 0 ? `Напишет ${addressees(people)}.` : '',
    reactions.length > 0
      ? `Откликнется сама — ${actions(reactions.length)}.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Продолжение на соседней вкладке — если ей есть что показать. */
function tabNext(
  g: WebGraph,
  lens: 'schedule' | 'rights',
): TourLink | undefined {
  const isFull =
    lens === 'schedule'
      ? g.ofKind(NODE.job).length > 0
      : roleFacts(g).length > 0;
  const text = lens === 'schedule' ? 'По расписанию' : 'Кому что можно';
  return isFull ? { lens, subject: '', text } : undefined;
}
