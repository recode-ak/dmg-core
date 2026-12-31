import { type Changer, changers } from '../graph/changers';
import { entries, isUsed } from '../graph/entries';
import { EDGE, isQuery, NODE } from '../graph/kinds';
import { uniqueBy } from '../graph/unique-by';
import type { WebNode } from '../graph/web-graph.types';
import { passages } from '../scene/passages';
import type { Band, Role, SceneEdge, SceneNode } from '../scene/scene.types';
import type { Lens } from './lens.types';
import {
  buttonWords,
  type CardOptions,
  card,
  EMPTY,
  item,
  list,
  put,
  section,
  whoWords,
} from './lens-kit';
import { count, lookOf, scheduleWords } from './words';

export const changesLens: Lens = {
  id: 'changes',
  tab: 'Кто меняет',
  question: 'Кто и как меняет',
  subjects: (g) =>
    g
      .ofKind(NODE.module)
      .map((m) => ({ title: m.label, nodes: g.children(m.id, NODE.aggregate) }))
      .filter((x) => x.nodes.length > 0),
  weight: (g, n) =>
    g.sources(n.id, EDGE.touches).filter((op) => !isQuery(op)).length,
  words: 'меняет изменить правит создаёт удаляет отвечает',
  jump: (_, node) =>
    node.kind === NODE.aggregate
      ? { id: node.id, text: 'Кто это меняет' }
      : undefined,
  build(ctx, id) {
    const { g } = ctx;
    const root = g.node(id);
    if (!root) return EMPTY;
    const { people, program, viewers } = changers(g, id);
    const alone = [...program, ...viewers];
    const crowd = alone.reduce((sum, c) => sum + c.calledBy.length, 0);
    const dense = Math.max(people.length, alone.length, crowd) > 9;
    const nodes = new Map<string, SceneNode>();
    const edges: SceneEdge[] = [];
    const ranks = new Map<string, number>([[id, 0]]);
    const core: SceneNode = {
      key: id,
      id,
      x: 0,
      y: 0,
      w: 124,
      h: 124,
      shape: 'hub',
      role: 'data',
      title: root.label,
      main: true,
    };
    nodes.set(id, core);
    const add = (
      node: WebNode,
      rank: number,
      options: CardOptions & {
        /** Подпись тесной карточки — короче обычной. */
        readonly brief?: string | undefined;
      } = {},
    ): void => {
      if (nodes.has(node.id)) return;
      nodes.set(
        node.id,
        card(ctx, node, {
          w: dense ? 236 : 186,
          ...options,
          ...(dense
            ? {
                dense,
                sub: options.brief,
              }
            : {}),
        }),
      );
      ranks.set(node.id, rank);
    };
    const link = (from: string, to: string, role: Role, soft = false): void => {
      if (edges.some((e) => e.from === from && e.to === to)) return;
      edges.push({
        key: `${from}>${to}`,
        from,
        to,
        role,
        style: 'side',
        arrow: true,
        ...(soft ? { soft } : {}),
      });
    };
    const addEntries = (op: WebNode, rank: number, side: -1 | 1): void => {
      for (const e of entries(g, op.id)) {
        for (const s of e.stories) {
          add(s.story, rank + side);
          link(s.story.id, op.id, 'person', s.shared);
        }
        if (e.stories.length === 0) {
          const from = e.via === 'signal' ? e.control : e.host;
          if (!from) continue;
          add(from, rank + side);
          link(from.id, op.id, lookOf(g, from).role);
        }
      }
    };
    for (const c of people) {
      const free = !isUsed(g, c.operation.id);
      const button = free ? 'без кнопки' : buttonWords(c.entries);
      const sub = [whoWords(c.operation), button].filter(Boolean).join(' · ');
      add(c.operation, -1, {
        sub: sub || undefined,
        brief: free ? button : whoWords(c.operation, 1) || undefined,
        loose: free,
      });
      link(c.operation.id, id, 'person');
      addEntries(c.operation, -1, -1);
      for (const by of c.calledBy) {
        add(by, -2);
        link(by.id, c.operation.id, lookOf(g, by).role);
      }
    }
    for (const c of alone) {
      const op = c.operation;
      const when = op.kind === NODE.job ? scheduleWords(op, ctx.offset) : '';
      const orphan = op.kind === NODE.useCase && !isUsed(g, op.id);
      const sub = when || (orphan ? 'никто не вызывает' : undefined);
      add(op, 1, { sub, brief: when || undefined });
      link(op.id, id, 'program', c.mode === 'scans');
      addEntries(op, 1, 1);
      const callers = c.calledBy;
      for (const by of callers) {
        const at =
          by.kind === NODE.job ? scheduleWords(by, ctx.offset) : undefined;
        add(by, 2, { sub: at, brief: at });
        link(by.id, op.id, lookOf(g, by).role);
      }
      for (const event of [op, ...(callers.length > 8 ? [] : callers)].flatMap(
        (x) =>
          x.kind === NODE.eventReaction
            ? g.targets(x.id, EDGE.subscribes).map((e) => [x, e] as const)
            : [],
      )) {
        add(event[1], (ranks.get(event[0].id) ?? 1) + 1);
        link(event[1].id, event[0].id, 'event');
      }
    }
    const all = [...nodes.values()];
    // Длинная крайняя колонка складывается в две: иначе текст не прочитать.
    const far = all.filter((n) => ranks.get(n.key) === 2);
    if (far.length > 16 && !all.some((n) => (ranks.get(n.key) ?? 0) > 2))
      for (const [i, n] of far.entries()) ranks.set(n.key, i % 2 === 0 ? 2 : 3);
    const { at, columns, via } = passages(
      all.map((n) => ({ ...n, rank: ranks.get(n.key) ?? 0 })),
      edges,
      { gapX: dense ? 64 : 84, gapY: 9 },
    );
    put(all, at);
    const lines = edges.map((e): SceneEdge => {
      const points = via.get(`${e.from}>${e.to}`);
      return points ? { ...e, points } : e;
    });
    const top = Math.min(...all.map((n) => n.y - n.h / 2)) - 40;
    const titleOf = (rank: number): string => {
      if (rank < -1) return 'Где это делают';
      if (rank === -1) return 'Что делает человек';
      if (rank === 1) return 'Что делает программа';
      return all
        .filter((n) => ranks.get(n.key) === rank)
        .every((n) => n.role === 'event')
        ? 'По какому поводу'
        : 'Что это запускает';
    };
    const heads = [...columns]
      .filter(([rank]) => rank !== 0)
      .map(
        ([rank, c]): Band => ({
          key: `head:${rank}`,
          kind: 'head',
          x: c.x - c.w / 2,
          y: top,
          w: c.w,
          h: 24,
          title:
            rank > 2 && titleOf(rank) === titleOf(rank - 1)
              ? ''
              : titleOf(rank),
          role: rank < 0 ? 'person' : 'program',
        }),
      );
    const stories = uniqueBy(
      people.flatMap((c) => c.entries.flatMap((e) => e.stories)),
      (s) => s.story.id,
    );
    const personNote = (c: Changer): string => {
      const where = uniqueBy(
        c.entries.flatMap((e) => e.stories.map((s) => s.story)),
        (s) => s.id,
      );
      const called = `следом за: ${list(c.calledBy, 2)}`;
      return [
        whoWords(c.operation, 4),
        buttonWords(c.entries),
        where.length > 0 ? `сценарии: ${list(where, 6)}` : '',
        c.calledBy.length > 0 ? called : '',
        isUsed(g, c.operation.id) ? '' : 'кнопки нет',
      ]
        .filter(Boolean)
        .join('; ');
    };
    const programNote = (c: Changer): string | undefined =>
      [
        c.operation.kind === NODE.job
          ? scheduleWords(c.operation, ctx.offset)
          : '',
        c.calledBy.length > 0 ? `следом за: ${list(c.calledBy, 2)}` : '',
      ]
        .filter(Boolean)
        .join('; ') || undefined;
    const way = (n: number): string =>
      count(n, 'способом', 'способами', 'способами');
    const inStories =
      stories.length > 0
        ? ` в ${count(stories.length, 'сценарии', 'сценариях', 'сценариях')}`
        : '';
    const looks =
      viewers.length > 0
        ? ` Ещё ${count(viewers.length, 'проверка', 'проверки', 'проверок')} по расписанию эти данные только просматривает.`
        : '';
    return {
      scene: {
        nodes: all,
        edges: lines,
        bands: heads,
        trace: 'path',
        focus: id,
      },
      lines: {
        solid: { message: 'кнопкой в сообщении' },
        soft: {
          person: 'экран общий: сценарий может быть и другой',
          program: 'просматривает, может и изменить',
        },
      },
      brief: {
        lead: `${
          people.length + program.length === 0
            ? `Действия, которое прямо меняет «${root.label}», нет. Возможно, это делают снаружи или попутно с соседними данными.`
            : people.length === 0
              ? `Человек «${root.label}» прямо не меняет — только программа, ${way(program.length)}.`
              : program.length === 0
                ? `«${root.label}» меняют только люди: ${way(people.length)}${inStories}.`
                : `Люди меняют «${root.label}» ${way(people.length)}${inStories}, программа — ${way(program.length)}.`
        }${looks}`,
        sections: [
          ...section(
            'Что делает человек',
            people.map((c) => item(c.operation, personNote(c))),
            'person',
          ),
          ...section(
            'Что делает программа',
            program.map((c) => item(c.operation, programNote(c))),
            'program',
          ),
          ...section(
            'Просматривает по расписанию',
            viewers.map((c) => item(c.operation, programNote(c))),
            'program',
            'Меняет ли заодно, видно только из описания.',
          ),
        ],
        caveats: [
          ...(edges.some((e) => e.soft && e.role === 'person')
            ? [
                'Пунктир от сценария: экран общий у нескольких сценариев, и в каком из них нажмут кнопку, заранее не видно.',
              ]
            : []),
          ...(viewers.length > 0
            ? ['Пунктир от программы: проверка эти данные просматривает.']
            : []),
          ...(program.some((c) => c.mode === 'works')
            ? [
                'Отклик на событие работает с данными, но мог их и только проверить.',
              ]
            : []),
        ],
      },
    };
  },
};
