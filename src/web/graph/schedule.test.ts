import { expect, test } from 'bun:test';
import { timetable } from './schedule';
import { WebGraph } from './web-graph';
import type { NodeProps, WebNode } from './web-graph.types';

const node = (id: string, kind: string, props: NodeProps = {}): WebNode => ({
  id,
  kind,
  label: id,
  description: '',
  props,
});
const job = (id: string, schedule: NodeProps['schedule']): WebNode =>
  node(id, 'job', schedule ? { schedule } : {});

const g = new WebGraph({
  app: { name: 'a', version: '1' },
  providers: [],
  nodes: [
    job('evening', { kind: 'dailyAt', hour: 21, minute: 0 }),
    job('morning', { kind: 'dailyAt', hour: 4, minute: 0 }),
    job('often', { kind: 'interval', intervalMs: 60_000 }),
    job('sometime', undefined),
    job('dawn', { kind: 'dailyAt', hour: 4, minute: 0 }),
    node('late', 'event'),
    node('opened', 'event'),
    node('open', 'useCase', { type: 'command' }),
    node('look', 'useCase', { type: 'query' }),
    node('letter', 'notification'),
    node('note', 'notification'),
    node('react', 'eventReaction'),
  ],
  edges: [
    { kind: 'emits', from: 'morning', to: 'late' },
    { kind: 'calls', from: 'dawn', to: 'open' },
    { kind: 'calls', from: 'dawn', to: 'look' },
    { kind: 'emits', from: 'open', to: 'opened' },
    { kind: 'notifiedBy', from: 'letter', to: 'late' },
    { kind: 'subscribes', from: 'react', to: 'late' },
    { kind: 'notifiedBy', from: 'note', to: 'opened' },
  ],
});

test('задания собраны по времени: частые — первыми, без расписания — последними', () => {
  const names = timetable(g).map((t) => t.jobs.map((j) => j.job.id));
  expect(names).toEqual([
    ['often'],
    ['morning', 'dawn'],
    ['evening'],
    ['sometime'],
  ]);
});

test('порядок и группы — по часам зрителя', () => {
  const names = timetable(g, 5 * 60).map((t) => t.jobs.map((j) => j.job.id));
  expect(names).toEqual([
    ['often'],
    ['evening'],
    ['morning', 'dawn'],
    ['sometime'],
  ]);
});

test('исход — событие или вызванная операция с её событиями; чтение не исход', () => {
  const read = timetable(g)
    .flatMap((t) => t.jobs)
    .flatMap((j) => j.outcomes)
    .map((o) => [
      o.node.id,
      o.messages.map((m) => m.id),
      o.reactions.map((r) => r.id),
    ]);
  expect(read).toEqual([
    ['late', ['letter'], ['react']],
    ['open', ['note'], []],
  ]);
});
