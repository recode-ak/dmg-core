import { describe, expect, test } from 'bun:test';
import { ServicePause } from './service-pause';

function setup(pauseMs = 10_000, timeoutMs = 5000) {
  const clock = { now: 1000 };
  const pause = new ServicePause(pauseMs, timeoutMs, () => clock.now);
  /** Вызов, не дождавшийся ответа. */
  const hang = () => pause.expire(pause.enter() as number);
  return { pause, clock, hang };
}

describe('ServicePause', () => {
  test('паузы нет — метка каждому вызову', () => {
    const { pause } = setup();

    expect([pause.enter(), pause.enter(), pause.enter()]).not.toContain(
      undefined,
    );
  });

  test('срок вызова ставит паузу ровно на pauseMs', () => {
    const { pause, clock, hang } = setup();

    expect(hang()).toBe(true);
    expect(pause.enter()).toBeUndefined();
    clock.now += 9999;
    expect(pause.enter()).toBeUndefined();
    clock.now += 1;
    expect(pause.enter()).toBeDefined();
  });

  test('пауза вышла — идёт один; ответ открывает всем', () => {
    const { pause, clock, hang } = setup();
    hang();
    clock.now += 10_000;

    expect(pause.enter()).toBeDefined();
    expect(pause.enter()).toBeUndefined();
    pause.clear();
    expect([pause.enter(), pause.enter()]).not.toContain(undefined);
  });

  test('проба не дождалась — новая пауза от её отказа', () => {
    const { pause, clock, hang } = setup();
    hang();
    clock.now += 10_000;
    const probe = pause.enter() as number;
    clock.now += 5000;

    expect(pause.expire(probe)).toBe(true);
    clock.now += 9999;
    expect(pause.enter()).toBeUndefined();
    clock.now += 1;
    expect(pause.enter()).toBeDefined();
  });

  test('опоздавший срок вызова до паузы не укорачивает срок пробы', () => {
    const { pause, clock } = setup(200, 1000);
    const first = pause.enter() as number;
    const second = pause.enter() as number;
    clock.now += 1000;
    pause.expire(first);
    clock.now += 200;
    expect(pause.enter()).toBeDefined();
    clock.now += 300;
    pause.expire(second);

    clock.now += 200;
    expect(pause.enter()).toBeUndefined();
    clock.now += 500;
    expect(pause.enter()).toBeDefined();
  });

  test('пауза короче срока: и первая, и после пробы — ровно pauseMs', () => {
    const { pause, clock, hang } = setup(200, 1000);
    const probeAfterPause = () => {
      clock.now += 199;
      expect(pause.enter()).toBeUndefined();
      clock.now += 1;
      const probe = pause.enter() as number;
      expect(probe).toBeDefined();
      return probe;
    };
    hang();
    const probe = probeAfterPause();
    clock.now += 1000;
    pause.expire(probe);

    probeAfterPause();
  });

  test('срок вызова, начатого до ответа сервиса, паузы не ставит', () => {
    const { pause } = setup();
    const late = pause.enter() as number;
    pause.clear();

    expect(pause.expire(late)).toBe(false);
    expect(pause.enter()).toBeDefined();
  });

  test('пауза короче срока: пока проба висит, вторая не идёт', () => {
    const { pause, clock, hang } = setup(1000, 5000);
    hang();
    clock.now += 1000;
    expect(pause.enter()).toBeDefined();

    clock.now += 4999;
    expect(pause.enter()).toBeUndefined();
    clock.now += 1;
    expect(pause.enter()).toBeDefined();
  });
});
