import type { MapPart } from '../system/system-map.types';
import type { Band, SceneNode, Way } from './scene/scene.types';
import { heightFor, type MeasureAt } from './scene/text';
import { type ChannelGroup, type ShownApp, versionNote } from './system-view';

/** Приложение на карте: рамка с карточками частей либо одна карточка. */
export interface AppBox {
  readonly key: string;
  readonly w: number;
  readonly h: number;
  /** Места — от левого верхнего угла. */
  readonly nodes: readonly SceneNode[];
  readonly bands: readonly Band[];
}

export interface BoxOptions {
  readonly measure: MeasureAt;
  /** Во сколько раз рамка шире, чем выше: ближайшее, что выходит. */
  readonly ratio: number;
  /** UI-модули по каналам; нет — вид одного бэкенда, делить нечего. */
  readonly front: readonly ChannelGroup[] | undefined;
  /** Карта сверена: нет версии — значит, её не сняли. */
  readonly checked: boolean;
}

const CARD = { w: 164, h: 30, gap: 7 };
const FRAME = { head: 34, pad: 11, gap: 9 };
const AREA = { head: 31, pad: 9 };
const LONE = { w: 200, wide: 300, h: 46 };
const MOST = 6;
/** Пометка рамки, чьё обращение вид не показывает: знак и причина. */
const SIGNS = { in: '→', out: '←', both: '↔' } as const;
const HIDDEN = { view: 'из фронтенда', channel: 'канал выключен' } as const;

/** Область рамки — бэкенд или фронтенд; каналов несколько — в ней их группы. */
interface Area {
  readonly title: string;
  readonly role: 'data' | 'person';
  readonly groups: readonly Group[];
}

interface Group {
  /** Имена каналов; нет — у области одна группа, и заголовок у них общий. */
  readonly title?: string;
  readonly cards: readonly SceneNode[];
}

export function partKey(part: string): string {
  return `part:${part}`;
}

export function appKey(app: string): string {
  return `app:${app}`;
}

export function markOf(way: Way, why: keyof typeof HIDDEN): string {
  return `${SIGNS[way]} ${HIDDEN[why]}`;
}

/** Приложение, части которого видны, — рамкой; прочие — карточкой с `notes`. */
export function appBox(
  { app, modules, screens }: ShownApp,
  notes: readonly string[],
  options: BoxOptions,
): AppBox {
  const { front, measure, ratio, checked } = options;
  const key = appKey(app.key);
  const version = versionNote(app, checked);
  const facts = [
    ...(app.away ? ['на другом сервере'] : []),
    ...(version ? [version] : []),
    // Есть пометка о версии — о графе говорят пунктир и легенда: двум
    // строкам подписи карточки всё не вместить.
    ...(app.page || app.away || version ? [] : ['устройство не описано']),
    ...(app.retiring ? ['выводится из работы'] : []),
  ];
  if (modules.length + screens.length === 0) {
    const sub = [...facts, ...notes].join(' · ');
    return lone(key, app.label, sub, app.page, notes.length > 0, measure);
  }
  const areas = [
    ...frontend(front ?? [], measure),
    ...(modules.length > 0 ? [backend(modules, measure)] : []),
  ];
  const note = facts.join(' · ');
  // Пометка встаёт на место версии: рамка от выбора не меняется.
  const notesWide = [note, markOf('both', 'view'), markOf('both', 'channel')];
  const least =
    2 * FRAME.pad +
    measure(app.label, 15, true) +
    Math.max(...notesWide.map((text) => measure(text, 14))) +
    24;
  const frames = Array.from({ length: MOST }, (_, i) =>
    framed(key, areas, { cols: i + 1, least, named: !!front, measure }),
  );
  const miss = ({ w, h }: AppBox) => Math.abs(Math.log(w / h / ratio));
  const best = frames.reduce((a, b) => (miss(b) < miss(a) ? b : a));
  const { w, h } = best;
  const frame: Band = {
    ...{ key, x: 0, y: 0, w, h },
    title: app.label,
    note,
    kind: 'box',
    main: true,
  };
  return { ...best, bands: [frame, ...best.bands] };
}

/** Канал один — его имя в заголовке области, несколько — у каждой группы своё. */
function frontend(groups: readonly ChannelGroup[], measure: MeasureAt): Area[] {
  const named = groups.map(({ channels, parts }) => ({
    title: listed(channels),
    cards: parts.map((part) => card(part, 'person', measure)),
  }));
  const [only, ...others] = named;
  if (!only) return [];
  return others.length === 0
    ? [
        {
          title: `Фронтенд · ${only.title}`,
          role: 'person',
          groups: [{ cards: only.cards }],
        },
      ]
    : [{ title: 'Фронтенд', role: 'person', groups: named }];
}

function backend(modules: readonly MapPart[], measure: MeasureAt): Area {
  const cards = modules.map((part) => card(part, 'data', measure));
  return { title: 'Бэкенд', role: 'data', groups: [{ cards }] };
}

/** «Бот», «Бот и Сайт», «Бот, Сайт и Киоск» */
export function listed(names: readonly string[]): string {
  const last = names.at(-1) ?? '';
  const rest = names.slice(0, -1);
  return rest.length > 0 ? `${rest.join(', ')} и ${last}` : last;
}

interface Grid {
  readonly cols: number;
  /** Уже этого рамке не быть: имя приложения и версия. */
  readonly least: number;
  /** Области подписаны; нет — в рамке один бэкенд, и подпись ни к чему. */
  readonly named: boolean;
  readonly measure: MeasureAt;
}

/** Области столбцом, карточки в них — одной сеткой не шире `cols`. */
function framed(
  key: string,
  areas: readonly Area[],
  { cols, least, named, measure }: Grid,
): AppBox {
  const head = named ? AREA.head : 0;
  const pad = named ? AREA.pad : 0;
  const groups = areas.flatMap((area) => area.groups);
  const nested = groups.some((group) => group.title);
  const sides = 2 * pad * (nested ? 2 : 1);
  const across = Math.min(cols, Math.max(...groups.map((g) => g.cards.length)));
  const titles = [
    ...(named ? areas.map((area) => measure(area.title, 15, true) + 28) : []),
    ...groups.flatMap(({ title }) =>
      title ? measure(title, 15, true) + 28 + 2 * pad : [],
    ),
  ];
  const inner = Math.max(
    least - 2 * FRAME.pad,
    across * (CARD.w + CARD.gap) - CARD.gap + sides,
    ...titles,
  );
  // Одинокая карточка на всю рамку выглядит полосой, а не карточкой.
  const room = (inner - sides + CARD.gap) / across - CARD.gap;
  const w = Math.min(room, CARD.w * 1.5);
  const nodes: SceneNode[] = [];
  const bands: Band[] = [];
  /** Кладёт карточки с угла; отдаёт низ последнего ряда. */
  const lay = (cards: readonly SceneNode[], left: number, top: number) => {
    let y = top;
    for (let from = 0; from < cards.length; from += across) {
      const line = cards.slice(from, from + across);
      const h = Math.max(...line.map((one) => one.h));
      for (const [i, one] of line.entries()) {
        const x = left + i * (w + CARD.gap) + w / 2;
        nodes.push({ ...one, w, h, x, y: y + h / 2 });
      }
      y += h + CARD.gap;
    }
    return y - CARD.gap;
  };
  let y = FRAME.head;
  for (const [i, { title, role, groups: own }] of areas.entries()) {
    const at = `${key}:${i}`;
    const top = y;
    const x = FRAME.pad;
    const inside: Band[] = [];
    y += head;
    for (const [j, group] of own.entries()) {
      if (!group.title) {
        y = lay(group.cards, x + pad, y);
        continue;
      }
      if (j > 0) y += CARD.gap;
      const bottom = lay(group.cards, x + 2 * pad, y + head) + pad;
      const box = { x: x + pad, y, w: inner - 2 * pad, h: bottom - y };
      const { title: name } = group;
      inside.push({
        key: `${at}:${j}`,
        ...box,
        title: name,
        role,
        kind: 'lane',
      });
      y = bottom;
    }
    y += pad;
    const box = { x, y: top, w: inner, h: y - top };
    if (named) bands.push({ key: at, ...box, title, role, kind: 'lane' });
    bands.push(...inside);
    y += FRAME.gap;
  }
  const h = y - FRAME.gap + FRAME.pad;
  return { key, w: inner + 2 * FRAME.pad, h, nodes, bands };
}

function card(
  part: MapPart,
  role: 'data' | 'person',
  measure: MeasureAt,
): SceneNode {
  const node: SceneNode = {
    key: partKey(part.key),
    ...{ x: 0, y: 0, w: CARD.w, h: CARD.h },
    shape: 'card',
    role,
    glyph: role === 'person' ? 'screen' : 'module',
    title: part.label,
    dense: true,
  };
  return { ...node, h: heightFor(node, measure, CARD.h) };
}

/** Приложение без видимых частей; пунктир — устройство не описано. */
function lone(
  key: string,
  title: string,
  sub: string,
  described: boolean,
  wide: boolean,
  measure: MeasureAt,
): AppBox {
  const w = wide ? LONE.wide : LONE.w;
  const node: SceneNode = {
    key,
    ...{ x: w / 2, y: 0, w, h: LONE.h },
    shape: 'card',
    role: 'plain',
    glyph: 'app',
    title,
    sub,
    ...(described ? {} : { loose: true }),
  };
  const h = heightFor(node, measure, LONE.h);
  return { key, w, h, nodes: [{ ...node, h, y: h / 2 }], bands: [] };
}
