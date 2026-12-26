import { describe, expect, test } from 'bun:test';
import { Halted } from './halt';
import { StageLock } from './stage-lock';

const live = new AbortController().signal;

/** Просит замок и помнит, когда его дали. */
function ask(lock: StageLock, exclusive: boolean, stopped = live) {
  const state = { held: false, release: () => {} };
  const done = lock.acquire(exclusive, stopped).then((release) => {
    state.held = true;
    state.release = release;
  });
  return Object.assign(state, { done });
}

const settle = () => Bun.sleep(0);

describe('StageLock', () => {
  test('общие держат вместе, исключительный ждёт их всех и держит один', async () => {
    const lock = new StageLock();
    const a = ask(lock, false);
    const b = ask(lock, false);
    const alone = ask(lock, true);
    await settle();
    expect([a.held, b.held, alone.held]).toEqual([true, true, false]);

    a.release();
    await settle();
    expect(alone.held).toBe(false);
    b.release();
    await settle();
    expect(alone.held).toBe(true);

    const c = ask(lock, false);
    const next = ask(lock, true);
    await settle();
    expect([c.held, next.held]).toEqual([false, false]);
    alone.release();
    await settle();
    expect([c.held, next.held]).toEqual([true, false]);
  });

  test('ждущего исключительного новые общие не обгоняют; после него — вместе', async () => {
    const lock = new StageLock();
    const a = ask(lock, false);
    const alone = ask(lock, true);
    const late = ask(lock, false);
    const later = ask(lock, false);
    await settle();
    expect([late.held, later.held]).toEqual([false, false]);

    a.release();
    await settle();
    expect([alone.held, late.held]).toEqual([true, false]);
    alone.release();
    await settle();
    expect([late.held, later.held]).toEqual([true, true]);
  });

  test('повторный release ничего не отпускает', async () => {
    const lock = new StageLock();
    const a = ask(lock, false);
    const b = ask(lock, false);
    const alone = ask(lock, true);
    await settle();

    a.release();
    a.release();
    await settle();

    expect([b.held, alone.held]).toEqual([true, false]);
  });

  test('остановка снимает ждущего из очереди и пускает следующих', async () => {
    const lock = new StageLock();
    const a = ask(lock, false);
    const halt = new AbortController();
    const alone = ask(lock, true, halt.signal);
    const late = ask(lock, false);
    await settle();

    halt.abort();
    await expect(alone.done).rejects.toThrow(Halted);
    await settle();

    expect([a.held, alone.held, late.held]).toEqual([true, false, true]);
  });

  test('после остановки замок не берётся, и свободный тоже', async () => {
    const halt = new AbortController();
    halt.abort();
    const lock = new StageLock();

    await expect(lock.acquire(false, halt.signal)).rejects.toThrow(Halted);
    const free = ask(lock, true);
    await settle();
    expect(free.held).toBe(true);
  });

  test('остановка после выдачи замка не трогает ни его, ни очередь', async () => {
    const halt = new AbortController();
    const lock = new StageLock();
    const a = ask(lock, false);
    const alone = ask(lock, true, halt.signal);
    await a.done;
    a.release();
    await alone.done;
    const next = ask(lock, false);
    await settle();

    halt.abort();
    await settle();
    expect(next.held).toBe(false);
    alone.release();
    await settle();
    expect(next.held).toBe(true);
  });
});
