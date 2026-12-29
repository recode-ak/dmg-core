import { describe, expect, spyOn, test } from 'bun:test';
import { counted } from './counted-signal.test-kit';
import { pause } from './pause';

describe('pause', () => {
  test('после паузы слушателя не остаётся', async () => {
    const { halt, listeners } = counted();

    await pause(1, halt.signal);

    expect(listeners.size).toBe(0);
  });

  test('остановка прерывает, снимает таймер и слушателя', async () => {
    const { halt, listeners } = counted();
    using cleared = spyOn(globalThis, 'clearTimeout');
    const waiting = pause(3_600_000, halt.signal);

    halt.abort();
    await waiting;

    expect(cleared).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });

  test('уже остановлен — сразу', async () => {
    await pause(3_600_000, AbortSignal.abort());
  });
});
