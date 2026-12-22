import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { type GenArgs, GenError, parseArgs } from './cli';
import { GenLayout } from './layout';
import { validate } from './validate';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'gen-validate-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function touch(rel: string) {
  const path = join(root, 'domain', rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '');
}

function args(argv: string[]): GenArgs {
  return parseArgs(
    argv,
    new GenLayout({ domain: 'domain/{m}', backend: 'packages/{m}/src' }, root),
  );
}

function message(argv: string[]): string {
  try {
    validate(args(argv));
  } catch (e) {
    expect(e).toBeInstanceOf(GenError);
    return (e as Error).message;
  }
  throw new Error('ожидалась ошибка');
}

test('имена не в kebab-case отклоняются', () => {
  expect(message(['module', 'Stream'])).toContain('kebab-case');
  touch('stream/stream.module.ts');
  expect(message(['aggregate', 'stream.My_Agg'])).toContain('kebab-case');
  touch('stream/student/student.ar.ts');
  expect(message(['uc', 'stream.student', 'CompleteStudent'])).toContain(
    'kebab-case',
  );
});

test('module: имя app зарезервировано — отказ, и с --adopt', () => {
  const reserved =
    'Имя модуля «app» зарезервировано: backend/app — общее реализаций (D-106)';

  expect(message(['module', 'app'])).toBe(reserved);
  expect(message(['module', 'app', '--adopt'])).toBe(reserved);
});

test('module: имя processes зарезервировано — отказ, и с --adopt', () => {
  const reserved =
    'Имя модуля «processes» зарезервировано: processes/ слоя домена — файлы процессов (D-168)';

  expect(message(['module', 'processes'])).toBe(reserved);
  expect(message(['module', 'processes', '--adopt'])).toBe(reserved);
});

test('module: модуль не должен существовать', () => {
  validate(args(['module', 'stream']));
  touch('stream/stream.module.ts');
  expect(message(['module', 'stream'])).toContain('уже существует');
});

test('aggregate: нужен модуль, агрегат не должен существовать', () => {
  expect(message(['aggregate', 'stream.student'])).toContain(
    'Модуль «stream» не найден',
  );
  touch('stream/stream.module.ts');
  validate(args(['aggregate', 'stream.student']));
  touch('stream/student/student.state.ts');
  expect(message(['aggregate', 'stream.student'])).toContain(
    'Агрегат «stream.student» уже существует',
  );
});

test('uc/er/job: нужен агрегат', () => {
  touch('stream/stream.module.ts');
  expect(message(['uc', 'stream.student', 'complete-student'])).toContain(
    'Агрегат «stream.student» не найден',
  );
  touch('stream/student/student.ar.test.ts');
  expect(message(['uc', 'stream.student', 'complete-student'])).toContain(
    'Агрегат «stream.student» не найден',
  );
  touch('stream/student/student.state.ts');
  validate(args(['uc', 'stream.student', 'complete-student']));
});

test('uc/er/job: имя уникально в модуле (Def и класс не двоятся)', () => {
  touch('stream/stream.module.ts');
  touch('stream/student/student.state.ts');
  touch('stream/group/group.state.ts');
  touch('stream/group/uc/complete-student.uc.ts');
  expect(message(['uc', 'stream.student', 'complete-student'])).toContain(
    'уже занято',
  );
  // другой вид с тем же именем — другой класс, допустимо
  validate(args(['er', 'stream.student', 'complete-student']));
});

test('dcs/dqs: нужен модуль, топик уникален', () => {
  expect(message(['dcs', 'stream', 'progress'])).toContain('не найден');
  touch('stream/stream.module.ts');
  validate(args(['dcs', 'stream', 'progress']));
  touch('stream/progress.dcs.ts');
  expect(message(['dcs', 'stream', 'progress'])).toContain('уже занято');
});

test('module: каталог без паспорта допустим (red-тесты, legacy), с паспортом — нет', () => {
  touch('wish/wish.test.ts');
  validate(args(['module', 'wish']));
  validate(args(['module', 'wish', '--adopt']));
  touch('wish/wish.module.ts');
  expect(message(['module', 'wish'])).toContain('уже существует');
  expect(message(['module', 'wish', '--adopt'])).toContain('уже существует');
});

test('aggregate: каталог агрегата без state допустим, со state — нет', () => {
  touch('wish/wish.module.ts');
  touch('wish/wish/wish.ar.test.ts');
  validate(args(['aggregate', 'wish.wish']));
  validate(args(['aggregate', 'wish.wish', '--adopt']));
  touch('wish/wish/wish.state.ts');
  expect(message(['aggregate', 'wish.wish'])).toContain('уже существует');
  expect(message(['aggregate', 'wish.wish', '--adopt'])).toContain(
    'уже существует',
  );
});

test('er --calls: чужой модуль с контрактом, имена в kebab-case', () => {
  touch('stream/stream.module.ts');
  touch('stream/student/student.state.ts');
  const er = ['er', 'stream.student', 'notify', '--calls'];
  expect(message([...er, 'users.get-user'])).toBe(
    `Контракт модуля «users» не найден: ${join(root, 'domain/users/contract.ts')} (вызов — по Def из контракта, D-45)`,
  );
  expect(message([...er, 'Users.getUser'])).toContain('kebab-case');
  touch('users/contract.ts');
  expect(() => validate(args([...er, 'users.get-user']))).not.toThrow();
});
