import { EDGE, NODE } from '../graph/kinds';
/** Человеческие слова для видов dmg. Вид, которого здесь нет, показывается словами поставщика из графа. */
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import type { Glyph, Role } from '../scene/scene.types';

interface Look {
  readonly word: string;
  readonly role: Role;
  readonly glyph: Glyph;
}

const LOOKS: Record<string, Look> = {
  [NODE.app]: { word: 'Приложение', role: 'plain', glyph: 'app' },
  [NODE.module]: { word: 'Часть программы', role: 'data', glyph: 'module' },
  [NODE.aggregate]: { word: 'Данные', role: 'data', glyph: 'data' },
  [NODE.useCase]: { word: 'Операция', role: 'person', glyph: 'operation' },
  [NODE.eventReaction]: {
    word: 'Программа делает сама',
    role: 'program',
    glyph: 'bolt',
  },
  [NODE.job]: {
    word: 'Программа делает по расписанию',
    role: 'program',
    glyph: 'clock',
  },
  [NODE.event]: { word: 'Событие', role: 'event', glyph: 'spark' },
  [NODE.error]: { word: 'Отказ', role: 'fault', glyph: 'fault' },
  [NODE.domainRule]: { word: 'Правило', role: 'plain', glyph: 'rule' },
  [NODE.process]: { word: 'Путь людей', role: 'plain', glyph: 'stage' },
  [NODE.stage]: { word: 'Этап пути', role: 'plain', glyph: 'stage' },
  [NODE.uiApp]: { word: 'Приложение для людей', role: 'plain', glyph: 'app' },
  [NODE.uiSet]: { word: 'Все разделы', role: 'plain', glyph: 'app' },
  [NODE.uiModule]: {
    word: 'Раздел приложения',
    role: 'person',
    glyph: 'module',
  },
  [NODE.story]: { word: 'Сценарий человека', role: 'person', glyph: 'person' },
  [NODE.screen]: { word: 'Экран', role: 'person', glyph: 'screen' },
  [NODE.action]: { word: 'Кнопка на экране', role: 'person', glyph: 'button' },
  [NODE.variant]: { word: 'Кнопка в деле', role: 'person', glyph: 'button' },
  [NODE.notificationAction]: {
    word: 'Кнопка в сообщении',
    role: 'person',
    glyph: 'button',
  },
  [NODE.notification]: { word: 'Сообщение', role: 'message', glyph: 'message' },
  [NODE.plug]: { word: 'Дело для человека', role: 'person', glyph: 'task' },
  [NODE.socket]: { word: 'Место для дел', role: 'plain', glyph: 'task' },
  [NODE.chatEntry]: { word: 'Вход в беседу', role: 'plain', glyph: 'signal' },
  [NODE.chatEntryPoint]: {
    word: 'Точка входа',
    role: 'plain',
    glyph: 'signal',
  },
  [NODE.chatMessenger]: { word: 'Мессенджер', role: 'plain', glyph: 'app' },
  [NODE.chatReaction]: {
    word: 'Программа делает сама в чате',
    role: 'program',
    glyph: 'bolt',
  },
  [NODE.chatSignal]: {
    word: 'Человек сделал в мессенджере',
    role: 'person',
    glyph: 'signal',
  },
};

/** Операцию, которую зовёт только программа, показываем её цветом. */
export function lookOf(g: WebGraph, node: WebNode): Look {
  const look = LOOKS[node.kind];
  if (!look)
    return { word: g.nodeKind(node.kind).label, role: 'plain', glyph: 'dot' };
  if (node.kind !== NODE.useCase) return look;
  if (node.props.type === 'query')
    return { word: 'Чтение данных', role: 'plain', glyph: 'read' };
  const callers = node.props.callers ?? [];
  return callers.length > 0 && callers.every((c) => c === 'system')
    ? { word: 'Операция программы', role: 'program', glyph: 'operation' }
    : look;
}

const EDGES: Record<string, readonly [out: string, back: string]> = {
  parent: ['Входит в', 'Входит в'],
  children: ['Внутри', 'Внутри'],
  [EDGE.touches]: ['Работает с данными', 'С этими данными работают'],
  [EDGE.calls]: ['Вызывает операцию', 'Её вызывают'],
  [EDGE.emits]: ['Сообщает программе событие', 'Когда случается'],
  [EDGE.subscribes]: ['Запускается событием', 'Программа откликается сама'],
  [EDGE.failsWith]: ['Может отказать', 'Кто так отказывает'],
  [EDGE.checks]: ['Проверяет правило', 'Кто проверяет'],
  [EDGE.dependsOn]: ['Опирается на', 'На неё опираются'],
  [EDGE.performs]: ['На этапе выполняется', 'В пути людей'],
  [EDGE.nests]: ['Внутри идёт другой путь', 'Вложен в этап'],
  [EDGE.includes]: ['Включает', 'Где участвует'],
  [EDGE.invokes]: ['Запускает операцию', 'Откуда запускают'],
  [EDGE.leads]: ['Ведёт в сценарий', 'Сюда ведут сценарии'],
  [EDGE.leadsTo]: ['Открывает экран', 'Сюда ведут кнопки'],
  [EDGE.links]: ['Ссылка на экран', 'Сюда ведут сообщения'],
  [EDGE.notifiedBy]: ['Приходит, когда', 'Кто откликается: сообщения и чат'],
  [EDGE.reads]: ['Показывает данные', 'Где показывают'],
  [EDGE.recipients]: ['Получателей находит', 'Кому помогает найти получателей'],
  [EDGE.catches]: ['Свой ответ на отказ', 'Где отвечают на отказ'],
  [EDGE.hosts]: ['Показывает дела', 'Где показывают'],
  [EDGE.plugs]: ['Попадает в', 'Какие дела сюда попадают'],
  [EDGE.redirects]: ['Завершается на экране', 'Сюда приходят сценарии'],
  [EDGE.refreshedBy]: ['Обновляется по событию', 'Что обновляется'],
  [EDGE.entry]: ['Входы', 'Вход приложения'],
  [EDGE.omits]: ['Не включает', 'Не включён в'],
  [EDGE.chatEnters]: ['Начинает с экрана', 'С чего сюда приходят из беседы'],
  [EDGE.chatOpens]: ['Ведёт ко входу', 'Откуда сюда входят'],
};

export function edgeWords(
  g: WebGraph,
  kind: string,
  direction: 'in' | 'out',
): string {
  const words = EDGES[kind];
  if (words) return words[direction === 'out' ? 0 : 1];
  const label = g.edgeKind(kind).label;
  return direction === 'out' ? label : `${label} — обратно`;
}

const MINUTE = 60_000;
function ago(ms: number): string {
  const minutes = Math.round(ms / MINUTE);
  if (minutes >= 1440 && minutes % 1440 === 0)
    return minutes === 1440 ? 'раз в сутки' : `раз в ${minutes / 1440} дн.`;
  if (minutes >= 60 && minutes % 60 === 0)
    return minutes === 60 ? 'раз в час' : `раз в ${minutes / 60} ч.`;
  return minutes === 1 ? 'раз в минуту' : `раз в ${minutes} мин.`;
}

export function scheduleWords(node: WebNode): string {
  const s = node.props.schedule;
  if (s?.kind === 'interval' && s.intervalMs) return ago(s.intervalMs);
  if (s?.kind === 'dailyAt') return 'раз в сутки';
  return 'по расписанию';
}

/** «1 сценарий, 2 сценария, 5 сценариев». */
export function count(
  n: number,
  one: string,
  few: string,
  many: string,
): string {
  const tail =
    n % 100 >= 11 && n % 100 <= 14
      ? many
      : n % 10 === 1
        ? one
        : n % 10 >= 2 && n % 10 <= 4
          ? few
          : many;
  return `${n} ${tail}`;
}
