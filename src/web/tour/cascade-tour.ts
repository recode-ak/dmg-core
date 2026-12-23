import { type Change, outcomeOf } from '../graph/effects';
import { type Entry, entries } from '../graph/entries';
import { NODE } from '../graph/kinds';
import { uniqueBy } from '../graph/unique-by';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import {
  afterWords,
  drawnCascade,
  effectWords,
  newsWords,
  partWords,
  totals,
} from '../lenses/cascade-lens';
import { list } from '../lenses/lens-kit';
import { count, lookOf, scheduleWords } from '../lenses/words';
import { lightOn } from './shots';
import { arrivals, doer, phrase, upper } from './speech';
import type { Tour, TourStep } from './tour.types';

/**
 * Одно действие волнами: нажали → изменилось → случилось → программа
 * откликнулась → людям пришло → человек ответил. Числа — те же, что на панели.
 */
export function cascadeTour(g: WebGraph, id: string): Tour | undefined {
  const root = g.node(id);
  if (!root) return undefined;
  const drawn = drawnCascade(g, root, false);
  const { waves, links } = drawn;
  const outcome = outcomeOf(g, drawn);
  const { data, events, messages, program, acts, answers, afterAnswer } =
    outcome;
  const seen = new Set([id]);
  const steps: TourStep[] = [];
  const tell = (title: string, text: string, fresh: Iterable<string>): void => {
    const news = new Set(fresh);
    for (const key of news) seen.add(key);
    const lit = new Set(seen);
    steps.push({
      lens: 'cascade',
      subject: id,
      title,
      text,
      shoot: (scene) => lightOn(scene, lit, news),
    });
  };
  const keysOf = (nodes: readonly WebNode[]): string[] =>
    nodes.map((n) => n.id);
  const back = [...waves].filter(([, w]) => w < 0).map(([key]) => key);
  tell(...opening(g, root), [id, ...back]);

  const isStory = root.kind === NODE.story;
  const now = data.filter((d) => d.now);
  const buttons = links
    .filter((l) => l.from === id && l.role === 'opens')
    .map((l) => l.to);
  if (isStory && acts.length > 0)
    tell(
      'Что человек может сделать',
      `${count(acts.length, 'действие', 'действия', 'действий')}: ${list(acts)}.`,
      [...buttons, ...keysOf(acts)],
    );
  if (now.length > 0)
    tell(
      now.some((d) => d.sure) ? 'Изменилось' : 'Программа проверяет',
      changeWords(now, root),
      [...(isStory ? [] : keysOf(acts)), ...now.map((d) => d.node.id)],
    );

  const near = events.filter((n) =>
    links.some(
      (l) =>
        l.to === n.id && (l.from === id || acts.some((a) => a.id === l.from)),
    ),
  );
  if (near.length > 0) {
    const names = new Set(keysOf(near));
    const heard = links.some((l) => names.has(l.from));
    tell(
      'Случилось',
      [
        isStory || near.length > 1
          ? `Возможны события: ${list(near, 4)}.`
          : links.some((l) => names.has(l.to) && l.soft)
            ? `Бывает не всегда: ${list(near)}.`
            : `Программа узнаёт о событии: ${list(near)}.`,
        heard
          ? 'Дальше программа действует сама.'
          : drawn.truncated
            ? ''
            : 'Ничего другого за этим не следует.',
      ]
        .filter(Boolean)
        .join(' '),
      names,
    );
  }

  const told = new Set([...seen, ...keysOf(messages)]);
  const later = [...outcome.keys].filter((key) => !told.has(key));
  if (later.length > 0) {
    const more = events.filter((n) => !near.includes(n));
    const next = data.filter((d) => !d.now);
    tell(
      program.length > 0 ? 'Программа откликнулась' : 'Что следом',
      [
        program.length > 0
          ? `Без человека — ${totals(outcome).program}: ${list(program)}.`
          : '',
        laterWords(next),
        more.length > 0 ? `По пути возможны события: ${list(more)}.` : '',
      ]
        .filter(Boolean)
        .join(' '),
      later,
    );
  }
  if (messages.length > 0)
    tell('Людям пришло', arrivals(g, messages), keysOf(messages));
  if (answers.length > 0)
    tell(
      'Человек может ответить',
      [
        `Кнопкой в сообщении: ${list(answers)}.`,
        afterAnswer.data.length > 0
          ? `Тогда ${afterAnswer.data.length > 1 ? 'изменятся и' : 'изменится и'} ${list(
              afterAnswer.data.map((d) => d.node),
              4,
            )}.`
          : '',
      ]
        .filter(Boolean)
        .join(' '),
      afterAnswer.keys,
    );
  steps.push({
    lens: 'cascade',
    subject: id,
    title: 'Всё вместе',
    text: [
      effectWords(outcome).length > 0
        ? `За «${root.label}» стоит: ${effectWords(outcome).join(', ')}.`
        : 'Дальше ничего не следует.',
      afterWords(outcome),
      partWords(drawn),
    ]
      .filter(Boolean)
      .join(' '),
  });
  return { title: `Что будет: ${root.label}`, steps };
}

/** «изменится «А»» или «изменятся «А», «Б»». */
function changing(nodes: readonly WebNode[]): string {
  return `${nodes.length > 1 ? 'изменятся' : 'изменится'} ${list(nodes, 4)}`;
}

/** Что изменилось самим действием; у одного действия — ещё и событием данных. */
function changeWords(now: readonly Change[], root: WebNode): string {
  const isStory = root.kind === NODE.story;
  const sure = now.filter((d) => d.sure);
  const maybe = now.filter((d) => !d.sure).map((d) => d.node);
  // Событий несколько — какое случится, скажет следующий шаг.
  const named = sure.map(({ node, news: [first, ...more] }) =>
    first && more.length === 0
      ? `«${node.label}»: ${newsWords(first)}`
      : `«${node.label}»`,
  );
  const isTold =
    root.kind === NODE.useCase &&
    sure.length <= 3 &&
    sure.some((d) => d.news.length);
  const change = changing(sure.map((d) => d.node));
  return [
    sure.length === 0
      ? ''
      : isTold
        ? `Сразу ${sure.length > 1 ? 'изменятся' : 'изменится'} ${named.join('; ')}.`
        : root.kind === NODE.job
          ? `Когда есть что менять, ${change}.`
          : isStory
            ? `От этого ${change}.`
            : `Сразу ${change}.`,
    maybe.length > 0
      ? `Программа просматривает ${list(maybe, 4)} и, возможно, что-то изменит.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function laterWords(next: readonly Change[]): string {
  const sure = next.filter((d) => d.sure).map((d) => d.node);
  const maybe = next.filter((d) => !d.sure).map((d) => d.node);
  return [
    sure.length > 0 ? `Следом ${changing(sure)}.` : '',
    maybe.length > 0 ? `Возможно, ${changing(maybe)}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** С чего всё началось. */
function opening(g: WebGraph, root: WebNode): [string, string] {
  if (root.kind === NODE.event)
    return ['Случилось', `«${root.label}». ${phrase(root.description)}`.trim()];
  if (root.kind === NODE.story)
    return ['Сценарий', `«${root.label}». ${phrase(root.description)}`.trim()];
  if (root.kind === NODE.job)
    return [
      'Пришло время',
      `Программа делает это сама, ${scheduleWords(root)}: «${root.label}».`,
    ];
  const found = entries(g, root.id);
  const pressed = found.filter((e) => e.via !== 'signal');
  const first = pressed[0];
  const who = whoDoes(root);
  const action = `Действие — «${root.label}».`;
  if (first?.host)
    return ['Нажали', `${whereWords(g, pressed, first, who)} ${action}`];
  if (found[0])
    return [
      'Человек сделал',
      `${who ? `${who} делает это прямо` : 'Прямо'} в мессенджере, без кнопки: «${found[0].control.label}». ${action}`,
    ];
  return [
    lookOf(g, root).role === 'program' ? 'Программа начала сама' : 'Сделали',
    `${who ? `${who} может: ` : ''}«${root.label}». ${phrase(root.description, 120)}`.trim(),
  ];
}

/** Подлежащее: «Сам студент», «Любой, кто вошёл,»; правило не называет никого — пусто. */
function whoDoes(root: WebNode): string {
  const who = upper(doer(root));
  return who.includes(',') ? `${who},` : who;
}

/** Первая кнопка и сколько ещё мест: место — экран, дело или сообщение, а не кнопка. */
function whereWords(
  g: WebGraph,
  pressed: readonly Entry[],
  first: Entry,
  who: string,
): string {
  const { host, control } = first;
  const press = who
    ? `${who} нажимает «${control.label}»`
    : `Кнопка «${control.label}»`;
  if (!host) return `${press}.`;
  const places = uniqueBy(pressed, (e) => e.host?.id ?? '').length;
  const more =
    places > 1
      ? ` и ещё ${count(places - 1, 'место', 'места', 'мест')}`
      : pressed.length > 1
        ? `, там же ещё ${count(pressed.length - 1, 'кнопка', 'кнопки', 'кнопок')}`
        : '';
  return `${press}${who ? ' —' : ','} ${lookOf(g, host).word.toLowerCase()} «${host.label}»${more}.`;
}
