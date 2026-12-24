import { expect, test } from 'bun:test';
import { codeTime, whenRuns } from './clock';

const HOUR = 60;
const said = (schedule: Parameters<typeof whenRuns>[0], hours: number) =>
  whenRuns(schedule, hours * HOUR).replaceAll('\u00a0', ' ');

test('час — по часам зрителя, в коде — UTC', () => {
  const daily = { kind: 'dailyAt', hour: 4, minute: 0 };
  expect(said(daily, 5)).toBe('каждый день в 09:00');
  expect(said(daily, 0)).toBe('каждый день в 04:00');
  expect(said(daily, 5.5)).toBe('каждый день в 09:30');
  expect(codeTime(daily)).toBe('04:00 UTC');
});

test('через полночь: час следующих или прошлых суток', () => {
  const late = { kind: 'dailyAt', hour: 21, minute: 0 };
  expect(said(late, 5)).toBe('каждый день в 02:00');
  const early = { kind: 'dailyAt', hour: 1, minute: 30 };
  expect(said(early, -3)).toBe('каждый день в 22:30');
});

test('день недели сдвигается вместе с полночью', () => {
  const at = (weekday: number, hour: number) => ({
    kind: 'weeklyAt',
    weekday,
    hour,
    minute: 0,
  });
  expect(said(at(2, 21), 5)).toBe('каждую среду в 02:00');
  expect(said(at(2, 10), 5)).toBe('каждый вторник в 15:00');
  expect(said(at(6, 21), 5)).toBe('каждое воскресенье в 02:00');
  expect(said(at(0, 1), -3)).toBe('каждую субботу в 22:00');
});

test('день месяца: конец месяца не выдаётся за число', () => {
  const at = (day: number, hour: number) => ({
    kind: 'monthlyAt',
    day,
    hour,
    minute: 0,
  });
  expect(said(at(5, 4), 5)).toBe('5-го числа каждого месяца в 09:00');
  expect(said(at(5, 21), 5)).toBe('6-го числа каждого месяца в 02:00');
  expect(said(at(1, 1), -3)).toBe('в последний день месяца в 22:00');
  expect(said(at(31, 21), 5)).toBe(
    'каждый месяц на следующий день после 31-го числа в 02:00',
  );
});

test('«раз в N» часа не имеет', () => {
  const often = { kind: 'interval', intervalMs: 3_600_000 };
  expect(said(often, 5)).toBe('раз в час');
  expect(said({ ...often, runAtStart: true }, 5)).toBe(
    'раз в час и при запуске',
  );
  expect(codeTime(often)).toBeUndefined();
  expect(said(undefined, 5)).toBe('по расписанию');
});
