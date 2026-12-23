import { describe, expect, test } from 'bun:test';
import { audiences } from '../graph/audiences';
import { changers } from '../graph/changers';
import { isCommand, NODE } from '../graph/kinds';
import { WebGraph } from '../graph/web-graph';
import type { NodeProps } from '../graph/web-graph.types';
import type { View } from '../lenses/lens.types';
import { foundLink, LENSES } from '../lenses/lenses';
import { library } from '../library.test-kit';
import type { TourStep } from './tour.types';
import { hasTour, tourOf } from './tours';

const measure = (text: string, px: number): number => text.length * px * 0.45;
const g = library();

function viewOf(graph: WebGraph, lens: string, id: string): View {
  const found = LENSES.find((l) => l.id === lens);
  if (!found) throw new Error(`Нет взгляда ${lens}`);
  const ctx = { g: graph, measure, dev: false, expanded: new Set<string>() };
  return found.build(ctx, id);
}
/** Карточки, которые шаг освещает. */
function litOf(graph: WebGraph, step: TourStep) {
  const { scene } = viewOf(graph, step.lens, step.subject);
  const lit = step.shoot?.(scene).lit?.nodes;
  return scene.nodes.filter((n) => lit?.has(n.key) ?? true);
}
const numberIn = (text: string, word: string): number =>
  Number(new RegExp(`(\\d+) ${word}`).exec(text)?.[1] ?? 0);

const rule = (...labels: string[]): NodeProps => ({
  type: 'command',
  callers: ['user'],
  policy: { op: 'anyOf', rules: labels.map((label) => ({ label })) },
});
/** Шесть ролей: у ведущего есть своё и общее, у остальных — по одному. */
const roles = new WebGraph({
  app: { name: 'a', version: '1' },
  providers: [],
  nodes: [
    ['own', rule('Ведущий')] as const,
    ['both', rule('Ведущий', 'Модератор')] as const,
    ...['Автор', 'Гость', 'Судья', 'Повар'].map(
      (label) => [`do-${label}`, rule(label)] as const,
    ),
  ].map(([id, props]) => ({
    id,
    kind: 'useCase',
    label: id,
    description: '',
    props,
  })),
  edges: [],
});

const cases = [
  ['changes', g, g.ofKind(NODE.aggregate).map((n) => n.id)],
  ['messages', g, ['']],
  ['schedule', g, ['']],
  ['rights', roles, ['']],
] as const;

describe('у вкладки свой показ', () => {
  for (const [lens, graph, ids] of cases) {
    test(`${lens}: шаги — на своей вкладке, со словами, свет — на нарисованном`, () => {
      expect(hasTour(lens)).toBe(true);
      for (const id of ids) {
        const { steps } = tourOf(graph, lens, id);
        expect(steps.length).toBeGreaterThan(1);
        expect(steps.length).toBeLessThanOrEqual(6);
        for (const step of steps) {
          expect([step.lens, step.subject]).toEqual([lens, id]);
          expect(step.text).toMatch(/^[«A-ZА-ЯЁ\d].*\.$/su);
          expect(litOf(graph, step).length).toBeGreaterThan(0);
        }
      }
    });
  }

  test('«Состояниям» и вкладкам разработчика показа не обещают', () => {
    expect(['states', 'modules', 'gaps', 'node'].some(hasTour)).toBe(false);
  });
});

describe('число в словах — столько карточек освещено', () => {
  test('кто меняет', () => {
    for (const { id } of g.ofKind(NODE.aggregate)) {
      const all = changers(g, id);
      const { steps } = tourOf(g, 'changes', id);
      for (const [title, part] of [
        ['Люди', all.people],
        ['Программа сама', all.program],
        ['Только просматривает', all.viewers],
      ] as const) {
        const step = steps.find((s) => s.title.startsWith(title));
        expect(step !== undefined).toBe(part.length > 0);
        if (!step) continue;
        if (title !== 'Только просматривает')
          expect(numberIn(step.title, 'способ')).toBe(part.length);
        const lit = new Set(litOf(g, step).map((n) => n.key));
        for (const other of [all.people, all.program, all.viewers].flat())
          expect(lit.has(other.operation.id)).toBe(part.includes(other));
      }
    }
  });

  test('сообщения', () => {
    const { steps } = tourOf(g, 'messages', '');
    for (const a of audiences(g)) {
      const step = steps.find((s) => s.title.startsWith(`${a.label} — `));
      if (!step) continue;
      const cards = litOf(g, step).filter((n) => n.role === 'message');
      expect(numberIn(step.title, 'сообщени')).toBe(a.notifications.length);
      expect(cards).toHaveLength(a.notifications.length);
    }
  });

  test('права: только этой роли и вместе с другими — в сумме столько, сколько освещено', () => {
    const { steps } = tourOf(roles, 'rights', '');
    const lead = steps.find((s) => s.title.startsWith('Ведущий'));
    expect(lead?.title).toBe('Ведущий — 2 действия');
    expect(lead?.text).toBe(
      'Только этой роли — 1: «own». Вместе с другими — 1: «both».',
    );
    if (!lead) return;
    const lit = litOf(roles, lead).filter((n) => roles.node(n.key));
    expect(lit).toHaveLength(2);
    expect(steps.at(-1)?.title).toBe('И остальные');
  });

  test('расписание', () => {
    const { steps } = tourOf(g, 'schedule', '');
    const parts = steps.slice(1);
    const said = parts.reduce((n, s) => n + numberIn(s.title, 'провер'), 0);
    expect(said).toBe(g.ofKind(NODE.job).length);
    for (const step of parts) {
      const jobs = litOf(g, step).filter(
        (n) => g.node(n.key)?.kind === NODE.job,
      );
      expect(jobs).toHaveLength(numberIn(step.title, 'провер'));
    }
  });
});

describe('«Что будет, если…» — каждое действие графа-образца', () => {
  const starts = [
    ...g.nodes.filter(isCommand),
    ...g.ofKind(NODE.job),
    ...g.ofKind(NODE.story),
  ];
  for (const { id } of starts) {
    test(`${id}: слова, панель и карточки одного цвета — одно число`, () => {
      const { scene, brief } = viewOf(g, 'cascade', id);
      const drawn = (role: string): number =>
        scene.nodes.filter((n) => (n.wave ?? 0) > 0 && n.role === role).length;
      const { steps } = tourOf(g, 'cascade', id);
      const last = steps.find((s) => s.title === 'Всё вместе')?.text;
      const sums = (text: string, word: string): number =>
        [...text.matchAll(new RegExp(`(\\d+) ${word}`, 'g'))].reduce(
          (n, m) => n + Number(m[1]),
          0,
        );
      const pairs = [
        ['program', 'действи'],
        ['message', 'сообщени'],
        ['data', 'вид'],
      ] as const;
      for (const [role, word] of pairs) {
        if (last !== undefined) expect(sums(last, word)).toBe(drawn(role));
        const listed = brief.sections
          .filter((s) => s.role === role)
          .reduce((n, s) => n + s.items.length, 0);
        expect(listed).toBe(drawn(role));
      }
      if (last !== undefined) expect(sums(last, 'событи')).toBe(drawn('event'));
    });
  }
});

test('найденное действие открывает «Что будет, если…», разработчику — все связи', () => {
  const node = g.node('lib/loan/giveBack');
  if (!node) throw new Error('Нет действия');
  expect(foundLink(g, LENSES, node, false)?.lens.id).toBe('cascade');
  expect(foundLink(g, LENSES, node, true)?.lens.id).toBe('node');
});
