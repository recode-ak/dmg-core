import { describe, expect, it } from 'bun:test';
import { LimitCalendar } from './limit-calendar';

const at = (iso: string) => Date.parse(iso);

describe('LimitCalendar', () => {
  // Пояс, момент, ждём начало суток.
  it.each([
    ['Asia/Almaty', '2026-12-24T13:05:00Z', '2026-12-23T19:00:00Z'],
    ['Asia/Almaty', '2026-12-31T20:00:00.500Z', '2026-12-31T19:00:00Z'],
    ['Asia/Almaty', '2026-12-31T18:59:59.999Z', '2026-12-30T19:00:00Z'],
    ['Asia/Almaty', '2026-12-31T19:00:00Z', '2026-12-31T19:00:00Z'],
    // 25 часов: сутки перевода и следующие.
    ['America/New_York', '2026-11-01T12:00:00Z', '2026-11-01T04:00:00Z'],
    ['America/New_York', '2026-11-02T12:00:00Z', '2026-11-02T05:00:00Z'],
    // 23 часа.
    ['Europe/Berlin', '2026-03-29T12:00:00Z', '2026-03-28T23:00:00Z'],
    ['Europe/Berlin', '2026-03-30T12:00:00Z', '2026-03-29T22:00:00Z'],
    // Полуночи нет: сутки начинаются в час ночи.
    ['Africa/Cairo', '2026-04-24T12:00:00Z', '2026-04-23T22:00:00Z'],
    ['America/Santiago', '2026-09-06T12:00:00Z', '2026-09-06T04:00:00Z'],
    // Полночей две: берётся первая.
    ['America/Havana', '2026-11-01T12:00:00Z', '2026-11-01T04:00:00Z'],
  ])('начало суток в %s для %s — %s', (zone, now, start) => {
    expect(new LimitCalendar(zone).dayStart(at(now))).toBe(at(start));
  });

  it.each([
    ['Asia/Almaty', '2026-12-24T13:05:00Z', 0, '2026-11-30T19:00:00Z'],
    ['Asia/Almaty', '2026-12-24T13:05:00Z', 1, '2026-12-31T19:00:00Z'],
    ['Asia/Almaty', '2026-12-31T20:00:00Z', 0, '2026-12-31T19:00:00Z'],
    ['America/New_York', '2026-12-15T00:00:00Z', 0, '2026-12-01T05:00:00Z'],
    ['America/New_York', '2026-11-15T00:00:00Z', 0, '2026-11-01T04:00:00Z'],
    ['America/New_York', '2026-11-15T00:00:00Z', 1, '2026-12-01T05:00:00Z'],
  ])('начало месяца в %s для %s, сдвиг %d — %s', (zone, now, shift, start) => {
    expect(new LimitCalendar(zone).monthStart(at(now), shift)).toBe(at(start));
  });
});
