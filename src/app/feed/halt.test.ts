import { describe, expect, spyOn, test } from 'bun:test';
import { Halted, halting, pause } from './halt';

/** Сигнал, считающий висящих слушателей: цикл ждёт на нём тысячи раз. */
function counted() {
  const halt = new AbortController();
  const listeners = new Set<unknown>();
  const add = halt.signal.addEventListener.bind(halt.signal);
  const remove = halt.signal.removeEventListener.bind(halt.signal);
  halt.signal.addEventListener = (...args: Parameters<typeof add>) => {
    listeners.add(args[1]);
    add(...args);
  };
  halt.signal.removeEventListener = (...args: Parameters<typeof remove>) => {
    if (args[0] === 'abort') listeners.delete(args[1]);
    remove(...args);
  };
  return { halt, listeners };
}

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
