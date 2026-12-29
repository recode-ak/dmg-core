import { describe, expect, test } from 'bun:test';
import { counted } from '../system/counted-signal.test-kit';
import { Halted, halting } from './halt';

describe('halting', () => {
  test.each([
    ['ответ', () => Promise.resolve(1)],
    ['отказ', () => Promise.reject(new Error('сбой'))],
  ])('%s работы доходит, слушателя не остаётся', async (_case, work) => {
    const { halt, listeners } = counted();

    await halting(work(), halt.signal).catch(() => {});
    await Bun.sleep(0);

    expect(listeners.size).toBe(0);
  });

  test('уже остановлен — Halted', async () => {
    const work = Promise.resolve(1);

    await expect(halting(work, AbortSignal.abort())).rejects.toThrow(Halted);
  });
});
