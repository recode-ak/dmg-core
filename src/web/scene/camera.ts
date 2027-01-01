import { clamp } from './curves';
import type { Camera, Frame, Insets } from './live.types';
import type { Scene, Trace } from './scene.types';
import { SUB, TITLE } from './text';

export type Area = Omit<Frame, 'a'>;

/** Что и куда поместить. */
export interface Fitting {
  readonly scene: Scene;
  /** Кадр показа; нет — обычная страница. */
  readonly shot?:
    | { readonly lit?: Trace; readonly frame?: ReadonlySet<string> }
    | undefined;
  /** Холст, px экрана. */
  readonly size: { readonly w: number; readonly h: number };
  readonly insets: Insets;
  /** Целиком, даже если текст станет мельче читаемого. */
  readonly whole: boolean;
}

/** Крупнее этого камера не подъезжает: сцена целиком и кадр показа. */
const CLOSE = { scene: 1.45, shot: 1.7 };
/** При таком масштабе в кадр показа берётся всё освещённое. */
const WIDE = 0.9;
/** Мельче этого текст первого кадра не бывает, px экрана. */
export const LEAST = 11;
/** Но если для целого нужно чуть мельче — лучше целое. */
export const TIGHT = 9.9;
/** Поле вокруг кадра показа, в единицах сцены: соседи видны краем. */
const AIR = 44;
/** Поля самого холста, px экрана: по бокам и сверху. */
const EDGE = { x: 24, y: 20 };
/** Столько рисунка остаётся на экране, как его ни тащи, px экрана. */
const HELD = 140;
/** Подпись планеты под кругом. */
const CAPTION = 36;

/** Камера на сцене: целиком, а если текст станет мельче читаемого — на главном. */
export function fitted(want: Fitting): Camera | undefined {
  const { scene, shot, size, insets, whole } = want;
  const w = size.w - insets.left - insets.right - 2 * EDGE.x;
  const h = size.h - insets.top - insets.bottom - 2 * EDGE.y;
  const near = (b: Area): number => Math.min(w / b.w, h / b.h);
  // Всё освещённое помещается крупно — в кадре оно всё, а не только новое.
  const lit = shot?.frame && boundsOf(scene, shot.lit?.nodes);
  const box =
    lit && near(lit) >= WIDE
      ? lit
      : (boundsOf(scene, shot?.frame) ?? boundsOf(scene));
  if (!box || size.w === 0) return undefined;
  const all = clamp(near(box), 0.3, shot ? CLOSE.shot : CLOSE.scene);
  const text = finest(scene);
  const k = whole || all * text >= TIGHT ? all : LEAST / text;
  const main = scene.nodes.find((n) => n.key === scene.focus);
  const at = (from: number, span: number, room: number, wish: number) => {
    const spare = Math.max(0, span - room / k) / 2;
    return from + span / 2 + clamp(wish - from - span / 2, -spare, spare);
  };
  const x = at(box.x, box.w, w, main?.x ?? box.x + box.w / 2);
  const y = at(box.y, box.h, h, main?.y ?? box.y);
  return {
    k,
    x: insets.left + EDGE.x + w / 2 - x * k,
    y: insets.top + EDGE.y + h / 2 - y * k,
  };
}

/** Ближе или дальше; место `at` экрана остаётся под указателем. */
export function zoomed(
  camera: Camera,
  factor: number,
  at: { readonly x: number; readonly y: number },
): Camera {
  const k = clamp(camera.k * factor, 0.2, 3);
  return {
    k,
    x: at.x - ((at.x - camera.x) / camera.k) * k,
    y: at.y - ((at.y - camera.y) / camera.k) * k,
  };
}

/** Камера, при которой край рисунка ещё виден: совсем с экрана он не уходит. */
export function held(
  camera: Camera,
  scene: Scene,
  { size, insets }: Pick<Fitting, 'size' | 'insets'>,
): Camera {
  const box = boundsOf(scene);
  if (!box) return camera;
  const { k } = camera;
  const keep = (
    at: number,
    from: number,
    span: number,
    low: number,
    high: number,
  ): number => {
    const seen = Math.min(HELD, span * k, (high - low) / 2);
    return clamp(at, low + seen - (from + span) * k, high - seen - from * k);
  };
  return {
    k,
    x: keep(camera.x, box.x, box.w, insets.left, size.w - insets.right),
    y: keep(camera.y, box.y, box.h, insets.top, size.h - insets.bottom),
  };
}

/** Наименьший сдвиг, при котором `box` в кадре; не помещается — виден его угол. */
export function reached(
  { x, y, k }: Camera,
  box: Area,
  { size, insets }: Pick<Fitting, 'size' | 'insets'>,
): Camera {
  const shift = (from: number, to: number, low: number, high: number) =>
    from < low || to - from > high - low ? low - from : Math.min(0, high - to);
  const left = box.x * k + x;
  const top = box.y * k + y;
  const { left: l, right: r, top: t, bottom: b } = insets;
  return {
    k,
    x: x + shift(left, left + box.w * k, l + EDGE.x, size.w - r - EDGE.x),
    y: y + shift(top, top + box.h * k, t + EDGE.y, size.h - b - EDGE.y),
  };
}

/** Рамка сцены или только названных ключей; пусто — `undefined`. */
export function boundsOf(
  { nodes, bands, edges }: Scene,
  keys?: ReadonlySet<string>,
): Area | undefined {
  const seen = (key: string): boolean => keys?.has(key) ?? true;
  const boxes = [
    ...nodes
      .filter((n) => seen(n.key))
      .map((n) => ({
        x: n.x - n.w / 2,
        y: n.y - n.h / 2,
        r: n.x + n.w / 2,
        b: n.y + n.h / 2 + (n.shape === 'planet' ? CAPTION : 0),
      })),
    ...bands
      .filter((b) => seen(b.key))
      .map((b) => ({ x: b.x, y: b.y, r: b.x + b.w, b: b.y + b.h })),
    ...edges
      .filter((e) => seen(e.from) && seen(e.to))
      .flatMap((e) => (e.points ?? []).map(([x, y]) => ({ x, y, r: x, b: y }))),
  ];
  if (boxes.length === 0) return undefined;
  const air = keys ? AIR : 0;
  const x = Math.min(...boxes.map((b) => b.x)) - air;
  const y = Math.min(...boxes.map((b) => b.y)) - air;
  const w = Math.max(...boxes.map((b) => b.r)) + air - x;
  const h = Math.max(...boxes.map((b) => b.b)) + air - y;
  return { x, y, w, h };
}

/** Самый мелкий текст сцены. */
function finest(scene: Scene): number {
  return scene.nodes.some((n) => n.sub) ? SUB : TITLE;
}
