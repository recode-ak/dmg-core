import { hasInterface, operationsOfStory } from '../graph/entries';
import { EDGE, isCommand, isQuery, NODE } from '../graph/kinds';
import { countStories, offWords, omittedStories } from '../graph/stories';
import { touchMode } from '../graph/touch-mode';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import type { Brief, SceneEdge, SceneNode } from '../scene/scene.types';
import type { Lens } from './lens.types';
import { section } from './lens-kit';
import { CORE_W, mapCore, type Pull } from './map-core';
import { type MapGroup, mapSides, SIDE_W } from './map-sides';
import { count, lookOf } from './words';

/** Просвет между краем и серединой: в нём линии меняют высоту. */
const GUTTER = 84;

export const mapLens: Lens = {
  id: 'map',
  tab: 'Карта',
  question: 'Что здесь может человек и что от этого меняется',
  words: 'обзор разделы возможности данные',
  build(ctx) {
    const { g } = ctx;
    const stories = storyGroups(g);
    const groups = stories.length > 0 ? stories : operationGroups(g);
    const omitted = omittedStories(g);
    const x = CORE_W / 2 + GUTTER + SIDE_W / 2;
    const sides = mapSides(ctx, groups, x, omitted);
    // Кто что меняет — напрямую, без цепочек событий: их показывает «Что будет, если».
    const reaches = groups
      .flatMap((group) => group.items)
      .flatMap((item) => reachOf(g, item).map((reach) => ({ item, ...reach })));
    const core = mapCore(
      ctx,
      sides.height,
      pullOf(reaches, sides.seat, sides.height),
    );
    const edges = new Map<string, SceneEdge>();
    for (const { item, data, soft } of reaches) {
      const from = sides.seat.get(item.id);
      if (!from) continue;
      const key = `${from.key}>${data.id}`;
      // «Ещё N» ведёт одной линией за всех спрятанных.
      if (edges.has(key) && soft) continue;
      edges.set(key, {
        key,
        from: from.key,
        to: data.id,
        role: lookOf(g, item).role,
        style: 'side',
        points: core.via(data.id, from.x < 0 ? -1 : 1),
        quiet: true,
        width: 1.4,
        ...(soft ? { soft } : {}),
      });
    }
    return {
      scene: {
        nodes: [...sides.nodes, ...core.nodes],
        edges: [...edges.values()],
        bands: [...sides.bands, ...core.bands],
        trace: 'near',
      },
      lines: {
        solid: { person: 'меняет человек', program: 'меняет программа' },
        soft: 'просматривает, может и изменить',
      },
      brief: briefOf(g, groups, stories.length > 0, omitted),
    };
  },
};

function storyGroups(g: WebGraph): MapGroup[] {
  return g
    .ofKind(NODE.uiModule)
    .map((node) => ({ node, items: g.children(node.id, NODE.story) }))
    .filter((group) => group.items.length > 0);
}

function operationGroups(g: WebGraph): MapGroup[] {
  const own: readonly string[] = [NODE.job, NODE.eventReaction];
  return g
    .ofKind(NODE.module)
    .map((node) => ({
      node,
      items: g
        .children(node.id)
        .filter((n) => isCommand(n) || own.includes(n.kind)),
    }))
    .filter((group) => group.items.length > 0);
}

interface Reach {
  readonly data: WebNode;
  /** Задание данные только просматривает: меняет ли, граф не говорит. */
  readonly soft: boolean;
}

/** Данные, которые меняет сценарий или операция — сама либо вызванной. */
function reachOf(g: WebGraph, item: WebNode): Reach[] {
  const own = item.kind === NODE.story ? operationsOfStory(g, item.id) : [item];
  const found = new Map<string, Reach>();
  for (const op of own.flatMap((o) => [o, ...g.targets(o.id, EDGE.calls)])) {
    if (isQuery(op)) continue;
    for (const data of g.targets(op.id, EDGE.touches)) {
      const soft = touchMode(g, op, data.id) === 'scans';
      if (found.get(data.id)?.soft ?? true) found.set(data.id, { data, soft });
    }
  }
  return [...found.values()];
}

/** Данные тянутся к тем, кто их меняет; никто — к середине. */
function pullOf(
  reaches: readonly { readonly item: WebNode; readonly data: WebNode }[],
  seat: ReadonlyMap<string, SceneNode>,
  height: number,
): Pull {
  const users = new Map<string, SceneNode[]>();
  for (const { item, data } of reaches) {
    const at = seat.get(item.id);
    if (at) users.set(data.id, [...(users.get(data.id) ?? []), at]);
  }
  const mean = (ids: readonly string[], axis: 'x' | 'y', none: number) => {
    const all = ids.flatMap((id) => users.get(id) ?? []).map((n) => n[axis]);
    return all.length > 0 ? all.reduce((a, b) => a + b, 0) / all.length : none;
  };
  return {
    x: (ids) => mean(ids, 'x', 0),
    y: (ids) => mean(ids, 'y', height * 0.55),
  };
}

/** Названий в одной строке панели: дальше — счётом. */
const NAMED = 14;

function briefOf(
  g: WebGraph,
  groups: readonly MapGroup[],
  byStory: boolean,
  omitted: ReadonlySet<string>,
): Brief {
  if (groups.length === 0) {
    const lead = 'Действий в этом графе нет.';
    return { lead, sections: [], caveats: [] };
  }
  const all = groups.flatMap((group) => group.items);
  const { live, off } = countStories(all, omitted);
  const parts = count(groups.length, 'API-модуль', 'API-модуля', 'API-модулей');
  const acts = count(all.length, 'действие', 'действия', 'действий');
  const ui = hasInterface(g);
  const items = groups.map(({ node, items }) => {
    const names = items.slice(0, NAMED).map((n) => n.label);
    const rest = items.length - names.length;
    const tail = rest > 0 ? ` и ещё ${rest}` : '';
    return {
      key: `box:${node.id}`,
      text: node.label,
      note: `${names.join(' · ')}${tail}`,
    };
  });
  return {
    lead: byStory
      ? `${count(groups.length, 'UI-модуль', 'UI-модуля', 'UI-модулей')}, ${count(live, 'сценарий', 'сценария', 'сценариев')} — по краям${offWords(off)}. В середине — что программа хранит. Линия от сценария к кругу: сценарий это меняет.`
      : `${parts} и ${acts}. В середине — что программа хранит.${ui ? '' : ' Интерфейса для людей нет.'}`,
    sections: section(
      byStory ? 'Что может человек' : 'API-модули и действия',
      items,
      'person',
    ),
    caveats: [
      'Кольцо вокруг круга: красное — меняет человек, бирюзовое — программа сама. Бледный круг — никто из показанных здесь его не меняет.',
      'Линии — только прямые изменения. Что случится следом, показывает «Что будет, если…».',
      ...(off > 0
        ? ['Пунктирный сценарий описан, но в приложение не включён.']
        : []),
      ...(byStory
        ? [
            'Красное кольцо без линии: это меняет действие, которого нет ни в одном сценарии.',
            'Экран может быть общим у нескольких сценариев: тогда линия идёт от каждого из них.',
          ]
        : []),
      ...(!byStory && ui
        ? [
            'Сценариев нет, поэтому по краям — действия программы. Откуда их запускают — «Все связи».',
          ]
        : []),
    ],
  };
}
