import { EDGE, isCommand, NODE } from './kinds';
import { uniqueBy } from './unique-by';
import type { WebGraph } from './web-graph';
import type { NodeProps, WebNode } from './web-graph.types';

/** Что может выйти из задания: событие либо вызванная операция. */
export interface Outcome {
  readonly node: WebNode;
  /** Сообщения людям по этому событию; у операции — по её событиям. */
  readonly messages: readonly WebNode[];
  /** Программа откликается на это сама. */
  readonly reactions: readonly WebNode[];
}

export interface ScheduledJob {
  readonly job: WebNode;
  readonly outcomes: readonly Outcome[];
}

/** Задания, которые запускаются в одно время. */
export interface Timetable {
  readonly key: string;
  readonly schedule: NodeProps['schedule'];
  readonly jobs: readonly ScheduledJob[];
}

const DAY = 86_400_000;

/** Расписание: частые — первыми, ежедневные — по часу. */
export function timetable(g: WebGraph): Timetable[] {
  const groups = new Map<string, Timetable & { jobs: ScheduledJob[] }>();
  for (const job of g.ofKind(NODE.job)) {
    const { schedule } = job.props;
    const { kind, intervalMs, hour, minute, runAtStart } = schedule ?? {};
    const parts = [kind, intervalMs, hour, minute, runAtStart];
    const key = parts.map((part) => part ?? '').join('/');
    const group = groups.get(key) ?? { key, schedule, jobs: [] };
    groups.set(key, group);
    group.jobs.push({ job, outcomes: outcomesOf(g, job) });
  }
  return [...groups.values()].sort(
    (a, b) => period(a.schedule) - period(b.schedule),
  );
}

function period(schedule: NodeProps['schedule']): number {
  if (schedule?.kind === 'interval') return schedule.intervalMs ?? DAY;
  if (schedule?.kind !== 'dailyAt') return Number.POSITIVE_INFINITY;
  return DAY + (schedule.hour ?? 0) * 60 + (schedule.minute ?? 0);
}

function outcomesOf(g: WebGraph, job: WebNode): Outcome[] {
  const events = g.targets(job.id, EDGE.emits);
  const calls = g.targets(job.id, EDGE.calls).filter(isCommand);
  return [
    ...events.map((node) => outcome(g, node, [node])),
    ...calls.map((node) => outcome(g, node, g.targets(node.id, EDGE.emits))),
  ];
}

function outcome(
  g: WebGraph,
  node: WebNode,
  events: readonly WebNode[],
): Outcome {
  const heard = events.flatMap((e) => g.sources(e.id, EDGE.notifiedBy));
  const programs = events.flatMap((e) => g.sources(e.id, EDGE.subscribes));
  const unique = (nodes: WebNode[]) => uniqueBy(nodes, (n) => n.id);
  return {
    node,
    messages: unique(heard.filter((n) => n.kind === NODE.notification)),
    reactions: unique([
      ...programs,
      ...heard.filter((n) => n.kind !== NODE.notification),
    ]),
  };
}
