/** Расписание словами: время — по часам зрителя, в коде оно записано по UTC. */
import { localTime, weekdayAt } from '../graph/schedule';
import type { Schedule } from '../graph/web-graph.types';

/** На сколько минут часы этого компьютера впереди UTC. */
export function viewerOffset(): number {
  return -new Date().getTimezoneOffset();
}

const WEEKDAYS = [
  'каждое воскресенье',
  'каждый понедельник',
  'каждый вторник',
  'каждую среду',
  'каждый четверг',
  'каждую пятницу',
  'каждую субботу',
];
const MINUTE = 60_000;

/** «каждый день в 09:00», «каждую среду в 02:00», «раз в час и при запуске». */
export function whenRuns(
  schedule: Schedule | undefined,
  offset = viewerOffset(),
): string {
  if (schedule?.kind === 'interval' && schedule.intervalMs) {
    const often = every(schedule.intervalMs);
    return schedule.runAtStart ? `${often} и при запуске` : often;
  }
  const day = schedule && dayWords(schedule, offset);
  if (!day) return 'по расписанию';
  const { hour, minute } = localTime(schedule, offset);
  return `${day} в\u00a0${clock(hour, minute)}`;
}

/** Час, как он записан в коде; у «раз в N» часа нет. */
export function codeTime(schedule: Schedule | undefined): string | undefined {
  if (!schedule || dayWords(schedule, 0) === undefined) return undefined;
  return `${clock(schedule.hour, schedule.minute)} UTC`;
}

function dayWords(schedule: Schedule, offset: number): string | undefined {
  const { shift } = localTime(schedule, offset);
  switch (schedule.kind) {
    case 'dailyAt':
      return 'каждый день';
    case 'weeklyAt':
      return WEEKDAYS[weekdayAt(schedule, shift)];
    case 'monthlyAt':
      return monthDay(schedule.day ?? 1, shift);
    default:
      return undefined;
  }
}

/** День месяца; в коротком месяце ядро берёт последний день, поэтому конец месяца — оговоркой. */
function monthDay(day: number, shift: number): string {
  if (shift < 0 && day === 1) return 'в последний день месяца';
  // Двадцать восьмое есть в любом месяце: дальше день может сдвинуться сам.
  if (shift === 0 || day < 28 || (shift < 0 && day === 28))
    return `${day + shift}-го числа каждого месяца`;
  return shift > 0
    ? `каждый месяц на следующий день после ${day}-го числа`
    : `каждый месяц накануне ${day}-го числа`;
}

function clock(hour = 0, minute = 0): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${two(hour)}:${two(minute)}`;
}

function every(ms: number): string {
  const minutes = Math.round(ms / MINUTE);
  if (minutes >= 1440 && minutes % 1440 === 0)
    return minutes === 1440 ? 'раз в сутки' : `раз в ${minutes / 1440} дн.`;
  if (minutes >= 60 && minutes % 60 === 0)
    return minutes === 60 ? 'раз в час' : `раз в ${minutes / 60} ч.`;
  return minutes === 1 ? 'раз в минуту' : `раз в ${minutes} мин.`;
}
