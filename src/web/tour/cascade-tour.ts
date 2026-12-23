import type { Link } from '../graph/cascade';
import { entries } from '../graph/entries';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import { drawnCascade } from '../lenses/cascade-lens';
import { list } from '../lenses/lens-kit';
import { count, lookOf, scheduleWords } from '../lenses/words';
import { lightOn } from './shots';
import { arrivals, phrase } from './speech';
import type { Tour, TourStep } from './tour.types';

/** Одно действие волнами: нажали → изменилось → случилось → программа откликнулась → людям пришло. */
export function cascadeTour(g: WebGraph, id: string): Tour | undefined {
  const root = g.node(id);
  if (!root) return undefined;
  const { waves, links } = drawnCascade(g, root, false);
  const nodesOf = (keys: Iterable<string>): WebNode[] =>
    [...keys].flatMap((key) => g.node(key) ?? []);
  const ahead = nodesOf([...waves].filter(([, w]) => w > 0).map(([k]) => k));
  const isKind =
    (...kinds: string[]) =>
    (n: WebNode): boolean =>
      kinds.includes(n.kind);
  const near = withoutEvents(id, links);
  const direct = ahead.filter((n) => near.has(n.id));
  const events = ahead.filter(
    (n) =>
      n.kind === 'event' &&
      links.some((l) => l.to === n.id && (l.from === id || near.has(l.from))),
  );
  const notes = ahead.filter(isKind('notification'));
  const taken = new Set([...direct, ...events, ...notes]);
  const later = ahead.filter((n) => !taken.has(n));
  const acts = direct.filter((n) => n.kind !== 'aggregate');
  const changed = direct.filter(isKind('aggregate'));
  const isStory = root.kind === 'story';
  const seen = new Set([id]);
  const steps: TourStep[] = [];
  const tell = (
    title: string,
    text: string,
    fresh: readonly WebNode[],
  ): void => {
    const news = new Set(fresh.map((n) => n.id));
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
  const back = nodesOf([...waves].filter(([, w]) => w < 0).map(([k]) => k));
  tell(...opening(g, root), [root, ...back]);
  if (isStory && acts.length > 0)
    tell(
      'Что человек может сделать',
      `${count(acts.filter((n) => n.kind === 'useCase').length, 'действие', 'действия', 'действий')}: ${list(acts.filter(isKind('useCase')))}.`,
      acts,
    );
  if (changed.length > 0)
    tell(
      'Изменилось',
      `Сразу изменится ${list(changed, 4)}.`,
      isStory ? changed : direct,
    );
  if (events.length > 0)
    tell(
      'Случилось',
      `Программа узнаёт о событии: ${list(events)}. Дальше она действует сама.`,
      events,
    );
  if (later.length > 0) {
    const replies = later.filter(
      isKind('eventReaction', 'chatReaction', 'useCase'),
    );
    const more = later.filter(isKind('aggregate'));
    tell(
      'Программа откликнулась',
      [
        replies.length > 0 ? `Без человека: ${list(replies)}.` : '',
        more.length > 0 ? `Следом изменится ${list(more, 4)}.` : '',
      ]
        .filter(Boolean)
        .join(' ') || `Следом: ${list(later)}.`,
      later,
    );
  }
  if (notes.length > 0) tell('Людям пришло', arrivals(g, notes), notes);
  const total = [
    count(
      ahead.filter(isKind('aggregate')).length,
      'вид данных',
      'вида данных',
      'видов данных',
    ),
    count(events.length, 'событие', 'события', 'событий'),
    count(notes.length, 'сообщение', 'сообщения', 'сообщений'),
  ].filter((words) => !words.startsWith('0 '));
  steps.push({
    lens: 'cascade',
    subject: id,
    title: 'Всё вместе',
    text:
      total.length > 0
        ? `За «${root.label}» стоит: ${total.join(', ')}. Волны говорят, что из чего следует, а не сколько это длится.`
        : 'Дальше в графе ничего не следует.',
  });
  return { title: `Что будет: ${root.label}`, steps };
}

/** Что случается до первого события: кнопки, операции, вызовы и данные. */
function withoutEvents(root: string, links: readonly Link[]): Set<string> {
  const near = new Set([root]);
  for (const at of near)
    for (const l of links)
      if (l.from === at && l.role !== 'emits' && l.role !== 'triggers')
        if (l.role !== 'notifies') near.add(l.to);
  near.delete(root);
  return near;
}

/** С чего всё началось. */
function opening(g: WebGraph, root: WebNode): [string, string] {
  if (root.kind === 'event')
    return ['Случилось', `«${root.label}». ${phrase(root.description)}`.trim()];
  if (root.kind === 'story')
    return ['Сценарий', `«${root.label}». ${phrase(root.description)}`];
  if (root.kind === 'job')
    return [
      'Пришло время',
      `Программа делает это сама, ${scheduleWords(root)}: «${root.label}».`,
    ];
  const found = entries(g, root.id);
  const first = found.find((e) => e.host) ?? found[0];
  if (first?.host)
    return [
      'Нажали',
      `Кнопка «${first.control.label}», ${lookOf(g, first.host).word.toLowerCase()} «${first.host.label}»${found.length > 1 ? ` и ещё ${count(found.length - 1, 'место', 'места', 'мест')}` : ''}. Это операция «${root.label}».`,
    ];
  return [
    lookOf(g, root).role === 'program' ? 'Программа начала сама' : 'Сделали',
    `«${root.label}». ${phrase(root.description, 120)}`,
  ];
}
