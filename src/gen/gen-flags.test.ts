import { expect, test } from 'bun:test';
import { GenFlags } from './gen-flags';

// Общий разбор флагов `gen` для своих видов и видов поставщиков; разбор
// своих видов целиком — в `cli.test.ts`.

test('--write и --dry-run: побеждает последний', () => {
  expect(GenFlags.parse(['--write', '--dry-run'], 'U').write).toBe(false);
  expect(GenFlags.parse(['--dry-run', '--write'], 'U').write).toBe(true);
});

test('--calls <значение>: повторяемый, значение не позиционный аргумент', () => {
  const flags = GenFlags.parse(
    ['er', 'a.b', 'x', '--calls', 'users.get-user', '--calls', 'b.c'],
    'U',
  );
  expect(flags.positional).toEqual(['er', 'a.b', 'x']);
  expect(flags.calls).toEqual(['users.get-user', 'b.c']);
  expect(GenFlags.parse(['er'], 'U').calls).toEqual([]);
});

test('--calls без значения — отказ', () => {
  expect(() => GenFlags.parse(['er', '--calls'], 'U')).toThrow(
    '--calls: нужно значение <модуль>.<uc>',
  );
  expect(() => GenFlags.parse(['er', '--calls', '--write'], 'U')).toThrow(
    '--calls: нужно значение <модуль>.<uc>',
  );
});

test('--schedule <значение>: последний побеждает, без значения — отказ', () => {
  const flags = GenFlags.parse(
    ['job', 'a.b', 'x', '--schedule', 'dailyAt', '--schedule', 'interval'],
    'U',
  );
  expect(flags.positional).toEqual(['job', 'a.b', 'x']);
  expect(flags.schedule).toBe('interval');
  expect(GenFlags.parse(['job'], 'U').schedule).toBeUndefined();
  expect(() => GenFlags.parse(['job', '--schedule'], 'U')).toThrow(
    '--schedule: нужно значение — вид расписания',
  );
});

test('--as без значения — отказ', () => {
  for (const argv of [['--as'], ['--as', '--write']]) {
    expect(() => GenFlags.parse(['uc', ...argv], 'U')).toThrow(
      '--as: нужно значение — create, update, get или list',
    );
  }
});
