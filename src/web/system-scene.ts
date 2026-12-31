import type { SystemMap } from '../system/system-map.types';
import { rankedScene } from './lenses/ranked-scene';
import { boundsOf, LEAST, TIGHT } from './scene/camera';
import type { Band, Scene, SceneNode } from './scene/scene.types';
import { type MeasureAt, SUB } from './scene/text';
import { type AppBox, appBox, appKey, listed } from './system-box';
import { pairKey, systemTraces } from './system-trace';
import {
  arrows,
  boardRows,
  channelGroups,
  neededBy,
  type ShownApp,
  type State,
} from './system-view';

/** Место под рисунок, px экрана. */
export interface Room {
  readonly w: number;
  readonly h: number;
}

/** Ширина рамок к высоте и ход слоёв: из этого выбирается рисунок. */
const RATIOS = [0.5, 0.75, 1, 1.4, 2, 3];
const FLOWS = ['down', 'right'] as const;
const GAPS = { gap: 34, rankGap: 56 };
const ROW = { above: 26, between: 16, head: 34, pad: 14, gap: 14 };
const ROWS = [
  ['needed', 'Обращений здесь не видно, но зависимость записана'],
  ['alone', 'С другими здесь не связаны'],
] as const;

interface Board {
  readonly scene: Scene;
  readonly w: number;
  readonly h: number;
}

/**
 * Сцена карты: приложения со связями — слоями, остальные — полосами под ними.
 * Раскладок несколько, берётся та, что крупнее ложится в `room`. Ни одна не
 * читается целиком — самая низкая из тех, что помещаются по ширине: двигать
 * рисунок остаётся только вниз.
 * @see src/web/system-scene.test.ts
 */
export function systemScene(
  map: SystemMap,
  state: State,
  measure: MeasureAt,
  room: Room,
): Scene {
  const boards = RATIOS.flatMap((ratio) =>
    FLOWS.map((flow) => arrange(map, state, measure, ratio, flow)),
  );
  const scale = ({ w, h }: Board) => Math.min(room.w / w, room.h / h);
  const largest = boards.reduce((a, b) => (scale(b) > scale(a) ? b : a));
  const fits = boards.filter(({ w }) => (w * LEAST) / SUB <= room.w);
  const tall =
    fits.length > 0
      ? fits.reduce((a, b) => (b.h < a.h ? b : a))
      : boards.reduce((a, b) => (b.w < a.w ? b : a));
  const { scene } = scale(largest) * SUB >= TIGHT ? largest : tall;
  return { ...scene, traces: systemTraces(map, state) };
}

function arrange(
  map: SystemMap,
  state: State,
  measure: MeasureAt,
  ratio: number,
  flow: 'down' | 'right',
): Board {
  const { view, off } = state;
  const rows = boardRows(map, view, off);
  const boxOf = (one: ShownApp, notes: readonly string[] = []): AppBox =>
    appBox(one, notes, {
      measure,
      ratio,
      front: view === 'both' ? channelGroups(one.app, off) : undefined,
      // В открытой сборке о неснятой версии не говорят.
      checked: map.checked !== undefined && !map.open,
    });
  const linked = rows.linked.map((one) => boxOf(one));
  const drawn = rankedScene(
    measure,
    linked.map(({ key, w, h }) => ({
      ...{ key, x: 0, y: 0, w, h },
      shape: 'card',
      role: 'plain',
      title: '',
    })),
    arrows(map, view, off).map(({ from, to, count }) => ({
      key: pairKey(from, to),
      from: appKey(from),
      to: appKey(to),
      role: 'plain',
      label: String(count),
      width: 2.2,
    })),
    { flow, ...GAPS },
  );
  const boxes = new Map(linked.map((box) => [box.key, box]));
  const nodes: SceneNode[] = [];
  const bands: Band[] = [];
  const put = (box: AppBox, x: number, y: number): void => {
    nodes.push(...box.nodes.map((n) => ({ ...n, x: n.x + x, y: n.y + y })));
    bands.push(...box.bands.map((b) => ({ ...b, x: b.x + x, y: b.y + y })));
  };
  for (const node of drawn.nodes) {
    const box = boxes.get(node.key);
    if (box) put(box, node.x - box.w / 2, node.y - box.h / 2);
    else nodes.push(node);
  }
  const edges = drawn.edges.map((edge) => ({
    ...edge,
    // Нажатие на линию — нажатие на число: ключ линии — его ключ и конец.
    grip: edge.key.replace(/:(from|to)$/, ''),
  }));
  const top = boundsOf({ nodes, bands, edges, trace: 'near' });
  const strips = ROWS.flatMap(([row, title]) => {
    const own = rows[row].map((one) =>
      boxOf(one, row === 'needed' ? ties(map, one) : []),
    );
    return own.length > 0 ? [{ key: `row:${row}`, title, boxes: own }] : [];
  });
  const width = Math.max(
    top?.w ?? ratio * 480,
    ...stripWidths(strips, measure),
  );
  const left = top?.x ?? 0;
  const placed = placeStrips(strips, width, measure);
  const floor = top ? top.y + top.h + ROW.above : 0;
  for (const { band, boxes: own } of placed) {
    bands.push({ ...band, x: band.x + left, y: band.y + floor });
    for (const { box, x, y } of own) put(box, x + left, y + floor);
  }
  const first = nodes.toSorted((a, b) => a.x + a.y - b.x - b.y)[0];
  const scene: Scene = {
    ...{ nodes, bands, edges, trace: 'near' },
    // Не помещается — открывается с левого верхнего угла, как текст.
    ...(first ? { focus: first.key } : {}),
  };
  const { w = 1, h = 1 } = boundsOf(scene) ?? {};
  return { scene, w, h };
}

/** Записанные зависимости словами: линия читалась бы как обращение. */
function ties(map: SystemMap, { app }: ShownApp): string[] {
  const users = neededBy(map, app.key).map((one) => one.label);
  const own = app.needs.filter((need) => need.key).map((need) => need.label);
  return [
    ...(users.length > 0 ? [`от него зависят: ${listed(users)}`] : []),
    ...(own.length > 0 ? [`зависит от: ${listed(own)}`] : []),
  ];
}

/** Полоса под рисунком: приложения без линий и чем они похожи. */
interface Strip {
  readonly key: string;
  readonly title: string;
  readonly boxes: readonly AppBox[];
}

interface PlacedStrip {
  readonly band: Band;
  readonly boxes: readonly {
    readonly box: AppBox;
    readonly x: number;
    readonly y: number;
  }[];
}

/** Уже этого полосе не стать: самое широкое приложение и заголовок. */
function stripWidths(strips: readonly Strip[], measure: MeasureAt): number[] {
  return strips.map(
    ({ title, boxes }) =>
      2 * ROW.pad +
      Math.max(measure(title, 15, true), ...boxes.map((box) => box.w)),
  );
}

/** Полосы друг под другом либо рядом — как ниже. */
function placeStrips(
  strips: readonly Strip[],
  width: number,
  measure: MeasureAt,
): PlacedStrip[] {
  const below: PlacedStrip[] = [];
  let y = 0;
  for (const strip of strips) {
    const placed = placeStrip(strip, 0, y, width);
    below.push(placed);
    y += placed.band.h + ROW.between;
  }
  const [first, second] = strips;
  const [least = 0, rest = 0] = stripWidths(strips, measure);
  const room = width - least - ROW.between;
  if (!first || !second || room < rest) return below;
  const beside = [
    placeStrip(first, 0, 0, least),
    placeStrip(second, least + ROW.between, 0, room),
  ];
  const h = Math.max(...beside.map(({ band }) => band.h));
  return h < y - ROW.between
    ? beside.map((one) => ({ ...one, band: { ...one.band, h } }))
    : below;
}

function placeStrip(
  { key, title, boxes }: Strip,
  left: number,
  top: number,
  w: number,
): PlacedStrip {
  const placed: { box: AppBox; x: number; y: number }[] = [];
  let x = ROW.pad;
  let y = ROW.head;
  let tall = 0;
  for (const box of boxes) {
    if (x > ROW.pad && x + box.w > w - ROW.pad) {
      x = ROW.pad;
      y += tall + ROW.gap;
      tall = 0;
    }
    placed.push({ box, x: left + x, y: top + y });
    x += box.w + ROW.gap;
    tall = Math.max(tall, box.h);
  }
  const h = y + tall + ROW.pad;
  return {
    band: { key, x: left, y: top, w, h, title, role: 'plain', kind: 'lane' },
    boxes: placed,
  };
}
