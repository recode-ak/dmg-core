import type { Band, Scene } from './scene.types';
import { isInside } from './trace';

/**
 * Что едет за указателем и на какую долю. Рамка-предмет — со всем, что внутри,
 * и за любую свою карточку; числа на её линиях — на полпути между концами.
 * Узел вне таких рамок едет один; ничего — тянут сам холст.
 * @see src/web/scene/carry.test.ts
 */
export function carriedWith(
  { nodes, bands, edges }: Scene,
  key: string,
): ReadonlyMap<string, number> {
  const node = nodes.find((one) => one.key === key);
  const frame = bands.find(
    (one) => one.main && (one.key === key || (node && isInside(node, one))),
  );
  if (!frame) return new Map(node ? [[key, 1]] : []);
  const chips = edges.flatMap(({ from, to }) =>
    from === frame.key ? [to] : to === frame.key ? [from] : [],
  );
  return new Map([
    ...nodes
      .filter((one) => chips.includes(one.key))
      .map((one) => [one.key, 0.5] as const),
    ...bands
      .filter((one) => holds(frame, one))
      .map((one) => [one.key, 1] as const),
    ...nodes
      .filter((one) => isInside(one, frame))
      .map((one) => [one.key, 1] as const),
  ]);
}

/** Рамка целиком внутри другой либо она сама. */
function holds(outer: Band, { x, y, w, h }: Band): boolean {
  return (
    x >= outer.x &&
    y >= outer.y &&
    x + w <= outer.x + outer.w &&
    y + h <= outer.y + outer.h
  );
}
