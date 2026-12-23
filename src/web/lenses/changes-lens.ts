import { type Changer, changers } from '../graph/changers';
import { entries } from '../graph/entries';
import { EDGE, isQuery, NODE } from '../graph/kinds';
import { uniqueBy } from '../graph/unique-by';
import type { WebNode } from '../graph/web-graph.types';
import { passages } from '../scene/passages';
import type { Band, Role, SceneEdge, SceneNode } from '../scene/scene.types';
import type { Lens } from './lens.types';
import {
  type CardOptions,
  card,
  EMPTY,
  item,
  list,
  put,
  section,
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
  jump: (_, node) =>
    node.kind === NODE.aggregate
      ? { id: node.id, text: 'Кто это меняет' }
      : undefined,
  build(ctx, id) {
    const { g } = ctx;
    const root = g.node(id);
    if (!root) return EMPTY;
    const { people, program } = changers(g, id);
    const crowd = program.reduce((sum, c) => sum + c.calledBy.length, 0);
    const dense = Math.max(people.length, program.length, crowd) > 9;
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
      options: CardOptions = {},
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
                sub:
                  node.kind === NODE.job || options.loose
                    ? options.sub
                    : undefined,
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
      const buttons = uniqueBy(c.entries, (e) => e.control.label).map(
        (e) => e.control.label,
      );
      const signal =
        c.entries.length > 0 && c.entries.every((e) => e.via === 'signal');
      add(c.operation, -1, {
        sub: signal
          ? 'человек сделал это в мессенджере'
          : buttons[0]
            ? `кнопка «${buttons[0]}»${buttons.length > 1 ? ` и ещё ${buttons.length - 1}` : ''}`
            : c.calledBy.length === 0
              ? 'кнопки в графе нет'
              : undefined,
        loose: c.entries.length + c.calledBy.length === 0,
      });
      link(c.operation.id, id, 'person');
      addEntries(c.operation, -1, -1);
      for (const by of c.calledBy) {
        add(by, -2);
        link(by.id, c.operation.id, lookOf(g, by).role);
      }
    }
    for (const c of program) {
      const op = c.operation;
      add(op, 1, {
        sub:
          op.kind === NODE.job
            ? scheduleWords(op)
            : c.entries.length + c.calledBy.length === 0 &&
                op.kind === NODE.useCase
              ? 'вызова в графе нет'
              : undefined,
      });
      link(op.id, id, 'program', c.mode === 'scans');
      addEntries(op, 1, 1);
      const callers = c.calledBy;
      for (const by of callers) {
        add(by, 2, {
          sub: by.kind === NODE.job ? scheduleWords(by) : undefined,
        });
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
    const storyList = uniqueBy(
      all.flatMap((n) => {
        const x = g.node(n.key);
        return x?.kind === NODE.story ? [x] : [];
      }),
      (n) => n.id,
    );
    const opsOf = (from: WebNode): string =>
      uniqueBy(
        edges
          .filter((e) => e.from === from.id)
          .flatMap((e) => g.node(e.to) ?? []),
        (n) => n.id,
      )
        .map((n) => n.label)
        .join(' · ');
    const modes: Record<Changer['mode'], string> = {
      changes: '',
      works: 'работает с ними по событию',
      scans: 'просматривает; меняет ли — граф не говорит',
      reads: '',
    };
    const noButton = people.filter(
      (c) => c.entries.length + c.calledBy.length === 0,
    );
    return {
      scene: {
        nodes: all,
        edges: lines,
        bands: heads,
        trace: 'path',
        focus: id,
      },
      brief: {
        lead:
          people.length + program.length === 0
            ? `В графе нет операции, которая меняет «${root.label}». Возможно, это делают снаружи или попутно с соседними данными.`
            : people.length === 0
              ? `Человек «${root.label}» прямо не меняет — только программа, ${count(program.length, 'способом', 'способами', 'способами')}.`
              : `Люди меняют «${root.label}» ${count(people.length, 'способом', 'способами', 'способами')} в ${count(storyList.length, 'сценарии', 'сценариях', 'сценариях')}, программа — ${count(program.length, 'способом', 'способами', 'способами')}.`,
        sections: [
          ...section(
            'Сценарии людей',
            storyList.map((s) => item(s, opsOf(s))),
            'person',
          ),
          ...section(
            'Прямо из сообщений',
            all.flatMap((n) => {
              const x = g.node(n.key);
              return x?.kind === NODE.notification ? [item(x, opsOf(x))] : [];
            }),
            'message',
          ),
          ...section(
            'Без человека',
            program.map((c) =>
              item(
                c.operation,
                modes[c.mode] ||
                  (c.calledBy.length > 0
                    ? `её вызывают: ${list(c.calledBy, 2)}`
                    : undefined),
              ),
            ),
            'program',
          ),
          ...section(
            'Кнопки в графе нет',
            noButton.map((c) => item(c.operation)),
            'person',
          ),
        ],
        caveats: [
          ...(edges.some((e) => e.soft && e.role === 'person')
            ? [
                'Пунктир от сценария: экран общий у нескольких сценариев, и в каком из них нажмут кнопку, граф не говорит.',
              ]
            : []),
          ...(program.some((c) => c.mode === 'scans')
            ? [
                'Пунктир от программы: задание просматривает эти данные; меняет ли — граф не говорит.',
              ]
            : []),
          ...(program.some((c) => c.mode === 'works')
            ? [
                'Отклик на событие «работает» с данными: граф не отличает запись от проверки.',
              ]
            : []),
        ],
      },
    };
  },
};
