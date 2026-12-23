import type { WebNode } from '../graph/web-graph.types';
import { spread } from '../scene/layout';
import type { Role, Scene, SceneEdge, SceneNode } from '../scene/scene.types';
import type { LensContext } from './lens.types';
import { card } from './lens-kit';

export interface HubItem {
  readonly node: WebNode;
  readonly sub?: string;
  readonly hubs: readonly string[];
}

export interface Hub {
  readonly key: string;
  readonly title: string;
  readonly role: Role;
}

/** Узлы по краям, круги-получатели в середине. */
export function hubScene(
  ctx: LensContext,
  hubs: readonly Hub[],
  items: readonly HubItem[],
  w: number,
): Scene {
  const order = new Map(hubs.map((h, i) => [h.key, i]));
  const sized = items.map((x) => ({
    ...x,
    card: card(ctx, x.node, { w, sub: x.sub, dense: true }),
  }));
  const first = (x: HubItem): number => order.get(x.hubs[0] ?? '') ?? 0;
  const sides: (typeof sized)[] = [[], []];
  // Каждый круг раздаёт свои узлы поровну влево и вправо.
  const load = [0, 0];
  for (const x of [...sized].sort((a, b) => first(a) - first(b))) {
    const side = (load[0] ?? 0) <= (load[1] ?? 0) ? 0 : 1;
    sides[side]?.push(x);
    load[side] = (load[side] ?? 0) + x.card.h + 5;
  }
  const degree = new Map(
    hubs.map((h) => [
      h.key,
      items.filter((x) => x.hubs.includes(h.key)).length,
    ]),
  );
  const nodes: SceneNode[] = [];
  const far = 290 + w / 2;
  const want = new Map<string, number[]>();
  sides.forEach((side, s) => {
    let y = -(load[s] ?? 0) / 2;
    for (const x of side) {
      Object.assign(x.card, { x: s === 0 ? -far : far, y: y + x.card.h / 2 });
      y += x.card.h + 5;
      nodes.push(x.card);
      for (const h of x.hubs) want.set(h, [...(want.get(h) ?? []), x.card.y]);
    }
  });
  const circles = hubs.map((h): SceneNode => {
    const word = Math.max(
      ...h.title.split(' ').map((part) => ctx.measure(part, 15, true)),
    );
    const d = Math.max(
      74 + Math.min(40, (degree.get(h.key) ?? 0) * 4),
      word / 0.8 + 6,
    );
    return {
      key: h.key,
      x: 0,
      y: 0,
      w: d,
      h: d,
      shape: 'hub',
      role: h.role,
      title: h.title,
      sub: String(degree.get(h.key) ?? 0),
    };
  });
  const mean = (key: string): number => {
    const ys = want.get(key) ?? [0];
    return ys.reduce((a, b) => a + b, 0) / ys.length;
  };
  const sizes = circles.map((c) => (circles.length > 4 ? c.h * 0.62 : c.h));
  const ys = spread(
    circles.map((c, i) => ({ size: sizes[i] ?? 0, want: mean(c.key) })),
    10,
  );
  // Столб кругов не длиннее краёв: снизу вверх поджимаем то, что вылезло.
  let floor = Math.max(...load) / 2 + 10;
  for (let i = ys.length - 1; i >= 0; i--) {
    ys[i] = Math.min(ys[i] ?? 0, floor - (sizes[i] ?? 0) / 2);
    floor = (ys[i] ?? 0) - (sizes[i] ?? 0) / 2 - 10;
  }
  ys.forEach((y, i) => {
    const c = circles[i];
    // Лёгкий зигзаг: круги не сливаются в столб, линии расходятся.
    if (c)
      Object.assign(c, {
        y,
        x: circles.length > 4 ? (i % 2 === 0 ? -80 : 80) : 0,
      });
  });
  nodes.push(...circles);
  const edges = sized.flatMap((x) =>
    x.hubs.map(
      (h): SceneEdge => ({
        key: `${x.node.id}>${h}`,
        from: x.node.id,
        to: h,
        role: hubs.find((k) => k.key === h)?.role ?? 'plain',
        style: 'side',
        quiet: true,
        width: 1.6,
      }),
    ),
  );
  return { nodes, edges, bands: [], trace: 'near' };
}
