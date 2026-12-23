import { changers } from '../graph/changers';
import { operationsOfStory } from '../graph/entries';
import { EDGE, isCommand, isQuery, NODE } from '../graph/kinds';
import { uniqueBy } from '../graph/unique-by';
import type { WebNode } from '../graph/web-graph.types';
import { halves } from '../scene/layout';
import type { Band, SceneEdge, SceneNode } from '../scene/scene.types';
import { heightFor } from '../scene/text';
import type { Lens } from './lens.types';
import { section, shortId } from './lens-kit';
import { count, lookOf } from './words';

export const mapLens: Lens = {
  id: 'map',
  tab: 'Карта',
  question: 'Что здесь может человек и что от этого меняется',
  build(ctx) {
    const { g } = ctx;
    const withStories = g
      .ofKind(NODE.uiModule)
      .filter((m) => g.children(m.id, NODE.story).length > 0);
    const byStory = withStories.length > 0;
    const groups = byStory
      ? withStories.map((m) => ({
          node: m,
          items: g.children(m.id, NODE.story),
        }))
      : g
          .ofKind(NODE.module)
          .map((m) => ({
            node: m,
            items: g
              .children(m.id)
              .filter(
                (n) =>
                  isCommand(n) ||
                  n.kind === NODE.job ||
                  n.kind === NODE.eventReaction,
              ),
          }))
          .filter((x) => x.items.length > 0);
    const omitted = new Set(
      g.doc.edges.filter((e) => e.kind === EDGE.omits).map((e) => e.to),
    );
    const W = 216;
    const nodes: SceneNode[] = [];
    const bands: Band[] = [];
    const place = (part: typeof groups, x: number): number => {
      let y = 0;
      for (const { node, items } of part) {
        const cards = items.map((s) => {
          const look = lookOf(g, s);
          const base = {
            key: s.id,
            id: s.id,
            x,
            y: 0,
            w: W,
            shape: 'card' as const,
            role: look.role,
            glyph: look.glyph,
            title: s.label,
            dense: true,
            ...(omitted.has(s.id) ? { loose: true, pale: true } : {}),
            ...(ctx.dev ? { sub: shortId(s.id) } : {}),
          };
          return { ...base, h: heightFor(base, ctx.measure, 28) };
        });
        const h = cards.reduce((sum, c) => sum + c.h + 4, 0) + 34;
        bands.push({
          key: `box:${node.id}`,
          id: node.id,
          x: x - W / 2 - 10,
          y,
          w: W + 20,
          h,
          title: node.label,
          kind: 'box',
          role: 'person',
        });
        let top = y + 30;
        for (const c of cards) {
          nodes.push({ ...c, y: top + c.h / 2 });
          top += c.h + 4;
        }
        y += h + 10;
      }
      return y - 10;
    };
    const [left, right] = halves(groups, (x) => x.items.length * 32 + 44);
    const CORE = 470;
    const side = CORE / 2 + W / 2 + 74;
    const height = Math.max(
      place(left, -side),
      right.length > 0 ? place(right, side) : 0,
      300,
    );

    // Кто что меняет — напрямую, без цепочек событий: их показывает «Что будет, если».
    const edges: SceneEdge[] = [];
    const users = new Map<string, Set<string>>();
    const sideOf = new Map(nodes.map((n) => [n.key, n]));
    for (const { items } of groups) {
      for (const s of items) {
        const ops = s.kind === NODE.story ? operationsOfStory(g, s.id) : [s];
        const reached = ops
          .flatMap((op) => [
            op,
            ...g.targets(op.id, EDGE.calls).filter(isCommand),
          ])
          .flatMap((op) => (isQuery(op) ? [] : g.targets(op.id, EDGE.touches)));
        for (const a of uniqueBy(reached, (n) => n.id)) {
          edges.push({
            key: `${s.id}>${a.id}`,
            from: s.id,
            to: a.id,
            role: lookOf(g, s).role,
            style: 'side',
            quiet: true,
            width: 1.4,
          });
          users.set(a.id, (users.get(a.id) ?? new Set()).add(s.id));
        }
      }
    }
    const mean = (
      ids: Iterable<string>,
      axis: 'x' | 'y',
      none: number,
    ): number => {
      const all = [...ids].flatMap((id) => sideOf.get(id)?.[axis] ?? []);
      return all.length > 0
        ? all.reduce((a, b) => a + b, 0) / all.length
        : none;
    };
    const usersOf = (items: readonly WebNode[]): string[] =>
      items.flatMap((a) => [...(users.get(a.id) ?? [])]);
    // Данные: модуль — рамка, агрегаты — круги внутри; самые нужные ближе к середине.
    const modules = g
      .ofKind(NODE.module)
      .map((m) => ({
        node: m,
        items: g
          .children(m.id, NODE.aggregate)
          .sort(
            (a, b) =>
              (users.get(b.id)?.size ?? 0) - (users.get(a.id)?.size ?? 0),
          ),
      }))
      .filter((m) => m.items.length > 0);
    // Данные — ближе к своим сценариям: по сторонам и по высоте.
    const frame = (m: CoreModule): number =>
      Math.max(m.cols * 104 + 16, ctx.measure(m.node.label, 15, true) + 32);
    const rows = coreRows(modules, CORE, frame)
      .map((row) =>
        row.sort(
          (a, b) =>
            mean(usersOf(a.items), 'x', 0) - mean(usersOf(b.items), 'x', 0),
        ),
      )
      .sort(
        (a, b) =>
          mean(usersOf(a.flatMap((m) => m.items)), 'y', height * 0.55) -
          mean(usersOf(b.flatMap((m) => m.items)), 'y', height * 0.55),
      );
    const CELL = 104;
    const LINE = 112;
    const heights = rows.map(
      (row) =>
        Math.max(...row.map((m) => Math.ceil(m.items.length / m.cols))) * LINE +
        34,
    );
    const total = heights.reduce((a, b) => a + b, 0) + (rows.length - 1) * 14;
    let y = Math.max(0, (height - total) / 2);
    rows.forEach((row, r) => {
      const widths = row.map(frame);
      const sum = widths.reduce((a, b) => a + b, 0) + (row.length - 1) * 14;
      let x = -sum / 2;
      const h = heights[r] ?? 0;
      row.forEach((m, c) => {
        const w = widths[c] ?? 0;
        bands.push({
          key: `box:${m.node.id}`,
          id: m.node.id,
          x,
          y,
          w,
          h,
          title: m.node.label,
          kind: 'box',
          role: 'data',
        });
        const lines = Math.ceil(m.items.length / m.cols);
        const free = (h - 34 - lines * LINE) / 2;
        const ordered = Array.from({ length: lines }, (_, r) =>
          m.items
            .slice(r * m.cols, (r + 1) * m.cols)
            .sort(
              (a, b) =>
                mean(users.get(a.id) ?? [], 'x', 0) -
                mean(users.get(b.id) ?? [], 'x', 0),
            ),
        ).flat();
        ordered.forEach((a, i) => {
          const who = changers(g, a.id);
          const n = who.people.length + who.program.length;
          const ring = [
            { role: 'person' as const, n: who.people.length },
            { role: 'program' as const, n: who.program.length },
          ].filter((r) => r.n > 0);
          const row = Math.floor(i / m.cols);
          const inRow = Math.min(m.cols, m.items.length - row * m.cols);
          const d = 26 + Math.min(38, Math.sqrt(n) * 8.5);
          nodes.push({
            key: a.id,
            id: a.id,
            x: x + w / 2 + ((i % m.cols) - (inRow - 1) / 2) * CELL,
            y: y + 32 + free + row * LINE + 32,
            w: d,
            h: d,
            shape: 'planet',
            role: 'data',
            title: a.label,
            ...(n === 0 ? { pale: true } : { ring }),
          });
        });
        x += w + 14;
      });
      y += h + 14;
    });
    const storyCount = groups.reduce((sum, x) => sum + x.items.length, 0);
    const items = groups.map((x) => ({
      key: `box:${x.node.id}`,
      text: x.node.label,
      note: x.items.map((s) => s.label).join(' · '),
    }));
    return {
      scene: { nodes, edges, bands, trace: 'near' },
      brief: {
        lead: byStory
          ? `${count(groups.length, 'раздел', 'раздела', 'разделов')} для человека, ${count(storyCount, 'сценарий', 'сценария', 'сценариев')} — по краям. В середине — что программа хранит. Линия от сценария к кругу: сценарий это меняет.`
          : groups.length === 0
            ? 'Операций в этом графе нет.'
            : `${count(groups.length, 'часть', 'части', 'частей')} и ${count(storyCount, 'операция', 'операции', 'операций')}. В середине — что программа хранит. Интерфейса для людей в графе нет.`,
        sections: section(
          byStory ? 'Что может человек' : 'Части и операции',
          items,
          'person',
        ),
        caveats:
          groups.length === 0
            ? []
            : [
                'Кольцо вокруг круга: красное — меняет человек, бирюзовое — программа сама. Бледный круг — в графе его не меняет никто.',
                'Линии — только прямые изменения. Что случится следом, показывает «Что будет, если…».',
                ...(omitted.size > 0
                  ? ['Пунктирный сценарий описан, но в приложение не включён.']
                  : []),
                ...(byStory
                  ? [
                      'Экран может быть общим у нескольких сценариев: тогда линия идёт от каждого из них.',
                    ]
                  : []),
              ],
      },
    };
  },
};

interface CoreModule {
  readonly node: WebNode;
  readonly items: readonly WebNode[];
  readonly cols: number;
}

/** Рамки модулей данных по строкам шириной не больше `width`. */
function coreRows(
  modules: readonly { node: WebNode; items: readonly WebNode[] }[],
  width: number,
  frame: (m: CoreModule) => number,
): CoreModule[][] {
  const sized = modules.map(
    (m): CoreModule => ({
      ...m,
      cols: m.items.length > 4 ? 4 : m.items.length,
    }),
  );
  const rows: CoreModule[][] = [];
  const rest = [...sized].sort((a, b) => frame(b) - frame(a));
  while (rest.length > 0) {
    const row: CoreModule[] = [];
    let free = width;
    for (let i = 0; i < rest.length; ) {
      const need = frame(rest[i] as CoreModule) + 14;
      if (need <= free || row.length === 0) {
        row.push(...rest.splice(i, 1));
        free -= need;
      } else i++;
    }
    rows.push(row);
  }
  return rows;
}
