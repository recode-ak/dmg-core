import { EDGE, isCommand, NODE } from './kinds';
import { uniqueBy } from './unique-by';
import type { WebGraph } from './web-graph';
import type { Schedule, WebNode } from './web-graph.types';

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
  readonly schedule: Schedule | undefined;
  readonly jobs: readonly ScheduledJob[];
}

const DAY = 86_400_000;
const DAY_MINUTES = 1440;

/** Час и минута по часам зрителя; `shift` — на сколько суток это позже (1) или раньше (−1), чем по UTC. */
export interface LocalTime {
  readonly hour: number;
  readonly minute: number;
  readonly shift: number;
}

/** Время расписания по часам, которые впереди UTC на `offset` минут. */
export function localTime(
  { hour = 0, minute = 0 }: Schedule,
  offset: number,
): LocalTime {
  const total = hour * 60 + minute + offset;
  const shift = Math.floor(total / DAY_MINUTES);
  const rest = total - shift * DAY_MINUTES;
  return { hour: Math.floor(rest / 60), minute: rest % 60, shift };
}

/** Расписание: частые — первыми, ежедневные — по часу у зрителя, следом — раз в неделю и в месяц. */
export function timetable(g: WebGraph, offset = 0): Timetable[] {
  const groups = new Map<string, Timetable & { jobs: ScheduledJob[] }>();
  for (const job of g.ofKind(NODE.job)) {
    const { schedule } = job.props;
    const {
      kind,
      intervalMs,
      alignUtc,
      runAtStart,
      hour,
      minute,
      weekday,
      day,
    } = schedule ?? {};
    const parts = [kind, intervalMs, alignUtc, runAtStart];
    const key = [...parts, hour, minute, weekday, day]
      .map((part) => part ?? '')
      .join('/');
    const group = groups.get(key) ?? { key, schedule, jobs: [] };
    groups.set(key, group);
    group.jobs.push({ job, outcomes: outcomesOf(g, job) });
  }
  return [...groups.values()].sort(
    (a, b) => period(a.schedule, offset) - period(b.schedule, offset),
  );
}

/** Порядок в расписании: по длине периода, внутри него — по времени. */
function period(schedule: Schedule | undefined, offset: number): number {
  if (schedule?.kind === 'interval') return schedule.intervalMs ?? DAY;
  const { hour, minute, shift } = localTime(schedule ?? {}, offset);
  const time = hour * 60 + minute;
  switch (schedule?.kind) {
    case 'dailyAt':
      return DAY + time;
    case 'weeklyAt':
      return 7 * DAY + weekdayAt(schedule, shift) * DAY_MINUTES + time;
    case 'monthlyAt':
      return 28 * DAY + (schedule.day ?? 1) * DAY_MINUTES + time;
    default:
      return Number.POSITIVE_INFINITY;
  }
}

/** День недели у зрителя: за полночью он другой. */
export function weekdayAt({ weekday = 0 }: Schedule, shift: number): number {
  return (weekday + shift + 7) % 7;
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
