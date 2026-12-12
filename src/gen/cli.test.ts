import { expect, test } from 'bun:test';
import { GenError, parseArgs as parse } from './cli';
import { GenLayout } from './layout';

const layout = new GenLayout(GenLayout.defaults, '.');
const parseArgs = (argv: string[]) => parse(argv, layout);

test('uc: модуль.агрегат + имя; по умолчанию dry-run, раскладка из настроек', () => {
  expect(parseArgs(['uc', 'stream.student', 'complete-student'])).toEqual({
    kind: 'uc',
    module: 'stream',
    aggregate: 'student',
    name: 'complete-student',
    write: false,
    adopt: false,
    layout,
  });
});

test('module: только имя модуля', () => {
  const a = parseArgs(['module', 'stream']);
  expect(a).toMatchObject({ kind: 'module', module: 'stream' });
  expect(a.aggregate).toBeUndefined();
  expect(a.name).toBeUndefined();
});

test('aggregate: модуль.агрегат без имени', () => {
  expect(parseArgs(['aggregate', 'stream.student'])).toMatchObject({
    kind: 'aggregate',
    module: 'stream',
    aggregate: 'student',
  });
});

test('dcs/dqs: модуль + топик в name', () => {
  expect(parseArgs(['dcs', 'stream', 'stream-progress'])).toMatchObject({
    kind: 'dcs',
    module: 'stream',
    name: 'stream-progress',
  });
});

test('опции: --write, --dry-run', () => {
  expect(parseArgs(['module', 'stream', '--write']).write).toBe(true);
  expect(parseArgs(['module', 'stream', '--write', '--dry-run']).write).toBe(
    false,
  );
});

test('корни — в .dmg/config.json (gen), не в опциях', () => {
  expect(() => parseArgs(['module', 'stream', '--domain-root', '/d'])).toThrow(
    'Неизвестная опция --domain-root',
  );
});

test('ошибки на русском', () => {
  const msg = (argv: string[]) => {
    try {
      parseArgs(argv);
    } catch (e) {
      expect(e).toBeInstanceOf(GenError);
      return (e as Error).message;
    }
    throw new Error('ожидалась ошибка');
  };
  expect(msg([])).toContain('Использование');
  expect(msg(['widget', 'a'])).toContain('Неизвестный вид');
  expect(msg(['uc', 'stream', 'x'])).toContain('<модуль>.<агрегат>');
  expect(msg(['uc', 'stream.student'])).toContain('имя');
  expect(msg(['module', 'stream.student'])).toContain('только имя модуля');
  expect(msg(['module', 'stream', '--bogus'])).toContain('Неизвестная опция');
  expect(msg(['module', 'a', 'b'])).toContain('лишний аргумент');
});

test('--adopt: режим для legacy-модуля, по умолчанию выключен', () => {
  expect(parseArgs(['module', 'wish', '--adopt']).adopt).toBe(true);
  expect(parseArgs(['module', 'wish']).adopt).toBe(false);
});

test('--facade больше нет: фасад — рантайм-граница без манифеста (D-42)', () => {
  expect(() => parseArgs(['module', 'stream', '--facade'])).toThrow(
    'Неизвестная опция --facade',
  );
});

test('--calls у er: модуль и UC чужого модуля, повторяемый', () => {
  const args = parseArgs([
    'er',
    'todo.task',
    'release-tasks',
    '--calls',
    'users.get-user',
    '--calls',
    'audit.log-entry',
  ]);
  expect(args.calls).toEqual([
    { module: 'users', uc: 'get-user' },
    { module: 'audit', uc: 'log-entry' },
  ]);
  expect(parseArgs(['er', 'todo.task', 'x']).calls).toBeUndefined();
});

test('--calls: только у er, значение <модуль>.<uc>, модуль чужой', () => {
  const msg = (argv: string[]) => {
    try {
      parseArgs(argv);
    } catch (e) {
      expect(e).toBeInstanceOf(GenError);
      return (e as Error).message;
    }
    throw new Error('ожидалась ошибка');
  };
  expect(msg(['uc', 'todo.task', 'x', '--calls', 'users.get-user'])).toBe(
    '--calls — только у gen er: UC чужого модуля зовёт реакция',
  );
  expect(msg(['module', 'todo', '--calls', 'users.get-user'])).toContain(
    'только у gen er',
  );
  for (const bad of ['users', 'users.a.b', '.get-user', 'users.']) {
    expect(msg(['er', 'todo.task', 'x', '--calls', bad])).toBe(
      `--calls: ожидается <модуль>.<uc>, получено «${bad}»`,
    );
  }
  expect(msg(['job', 'todo.task', 'x', '--calls', 'users.get-user'])).toBe(
    '--calls — только у gen er: UC чужого модуля зовёт реакция',
  );
  const twice = ['er', 'todo.task', 'x', '--calls', 'users.get-user'];
  expect(msg([...twice, '--calls', 'users.get-user'])).toBe(
    '--calls: «users.get-user» указан дважды',
  );
  expect(msg([...twice, '--calls', 'shop.get-user'])).toBe(
    '--calls: GetUserUcDef — у users.get-user и shop.get-user; одно имя Def в реакции — по одному вызову',
  );
  for (const name of ['ok', 'caller', 'trace']) {
    expect(msg(['er', 'todo.task', 'x', '--calls', `users.${name}`])).toBe(
      `--calls: UC «${name}» — имя занято в react заготовки; вызов — руками`,
    );
  }
  expect(msg(['er', 'todo.task', 'x', '--calls', 'todo.get-task'])).toBe(
    '--calls: «todo» — свой модуль; UC своего модуля реакция не зовёт — операция домена (D-43)',
  );
});

test('--schedule: только у job, значение — вид расписания JobSchedule', () => {
  expect(parseArgs(['job', 'todo.task', 'sync']).schedule).toBeUndefined();
  expect(
    parseArgs(['job', 'todo.task', 'sync', '--schedule', 'interval']).schedule,
  ).toBe('interval');
  expect(() =>
    parseArgs(['uc', 'todo.task', 'x', '--schedule', 'interval']),
  ).toThrow('--schedule — только у gen job: вид расписания задания');
  expect(() =>
    parseArgs(['job', 'todo.task', 'sync', '--schedule', 'hourly']),
  ).toThrow(
    '--schedule: ожидается dailyAt, interval, weeklyAt или monthlyAt, получено «hourly»',
  );
});
