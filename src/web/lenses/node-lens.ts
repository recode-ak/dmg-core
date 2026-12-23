import { audiences } from '../graph/audiences';
import { neighbours } from '../graph/neighbours';
import { layered } from '../scene/layout';
import type { SceneEdge, SceneNode } from '../scene/scene.types';
import { heightFor } from '../scene/text';
import type { Lens } from './lens.types';
import { card, EMPTY, hintOf, item, put, section, shortId } from './lens-kit';
import { count, edgeWords, lookOf } from './words';

export const nodeLens: Lens = {
  id: 'node',
  tab: 'Узел',
  question: 'Все связи узла',
  subjects(g) {
    const kinds = [...new Set(g.nodes.map((n) => n.kind))];
    return kinds.map((k) => ({
      title: g.nodeKind(k).label,
      nodes: g.ofKind(k),
    }));
  },
  more: true,
  // Контейнеры связаны со всем подряд — начинать с них неинтересно.
  weight: (g, n) =>
    (g.in(n.id).length + g.out(n.id).length) *
    (['useCase', 'aggregate'].includes(n.kind) ? 100 : 1),
  jump: (_, node) => ({ id: node.id, text: 'Все связи узла' }),
  build(ctx, id) {
    const { g } = ctx;
    const root = g.node(id);
    if (!root) return EMPTY;
    const groups = neighbours(g, id);
    const people = audiences(g);
    const cap = groups.filter((x) => x.nodes.length > 4).length > 2 ? 5 : 9;
    const nodes = new Map<string, SceneNode & { rank: number }>();
    const edges: SceneEdge[] = [];
    nodes.set(id, {
      ...card(ctx, root, { main: true, w: 210, sub: lookOf(g, root).word }),
      rank: 0,
    });
    for (const group of groups) {
      const side = group.direction === 'in' ? -1 : 1;
      const hub = `kind:${group.direction}:${group.kind}`;
      const words = edgeWords(g, group.kind, group.direction);
      const title =
        ctx.dev && !['parent', 'children'].includes(group.kind)
          ? `${group.kind} · ${group.nodes.length}`
          : `${words} · ${group.nodes.length}`;
      const base = {
        key: hub,
        x: 0,
        y: 0,
        w: Math.min(260, Math.ceil(ctx.measure(title, 15)) + 24),
        shape: 'chip' as const,
        role: 'plain' as const,
        title,
      };
      nodes.set(hub, {
        ...base,
        h: heightFor(base, ctx.measure, 26),
        rank: side,
      });
      edges.push({
        key: `${hub}|${id}`,
        from: side < 0 ? hub : id,
        to: side < 0 ? id : hub,
        role: 'plain',
        style: 'side',
        width: 2,
      });
      const shown = ctx.expanded.has(hub)
        ? group.nodes
        : group.nodes.slice(0, group.nodes.length > cap + 1 ? cap : cap + 1);
      for (const n of shown) {
        const sub = hintOf(g, n, people);
        const c = card(ctx, n, {
          w: 240,
          sub,
          ...(nodes.has(n.id) ? { key: `${hub}:${n.id}` } : {}),
        });
        nodes.set(c.key, { ...c, rank: side * 2 });
        edges.push({
          key: `${hub}|${c.key}`,
          from: side < 0 ? c.key : hub,
          to: side < 0 ? hub : c.key,
          role: c.role,
          style: 'side',
          width: 1.4,
        });
      }
      if (shown.length < group.nodes.length) {
        const more = `more:${hub}`;
        nodes.set(more, {
          key: more,
          x: 0,
          y: 0,
          w: 230,
          h: 28,
          shape: 'chip',
          role: 'plain',
          title: `Показать ещё ${group.nodes.length - shown.length}`,
          loose: true,
          rank: side * 2,
        });
        edges.push({
          key: `${hub}|${more}`,
          from: side < 0 ? more : hub,
          to: side < 0 ? hub : more,
          role: 'plain',
          style: 'side',
          soft: true,
          width: 1.4,
        });
      }
    }
    const all = [...nodes.values()];
    put(all, layered(all, edges, { gapX: 66, gapY: 8 }).at);
    const total = groups.reduce((sum, x) => sum + x.nodes.length, 0);
    return {
      scene: { nodes: all, edges, bands: [], trace: 'path' },
      brief: {
        lead: `${count(total, 'связь', 'связи', 'связей')}. Слева — кто опирается на узел, справа — на что опирается он.`,
        sections: groups.flatMap((x) =>
          section(
            `${edgeWords(g, x.kind, x.direction)}${ctx.dev ? ` (${x.kind})` : ''}`,
            x.nodes.map((n) =>
              item(n, ctx.dev ? shortId(n.id) : hintOf(g, n, people)),
            ),
          ),
        ),
        caveats: [],
      },
    };
  },
};
