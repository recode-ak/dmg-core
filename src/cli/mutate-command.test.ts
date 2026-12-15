import { describe, expect, test } from 'bun:test';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MutateCommand,
  type MutateRunner,
  ProcessRunner,
} from './mutate-command';

const SOURCE = [
  'export function ok(a: number) {',
  '  return a >= 0;',
  '}',
  '',
].join('\n');

/**
 * Проект во временном каталоге и подменённый запуск: git отдаёт дифф строки 2,
 * тест «ловит» мутанта, только если в файле `a > 0`.
 */
function setup(over: Partial<MutateRunner> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dmg-mutate-'));
  writeFileSync(join(root, 'x.ts'), SOURCE);
  const seen: string[] = [];
  const runner: MutateRunner = {
    git: (args) => {
      if (args[0] === 'rev-parse')
        return args[1] === '--show-toplevel' ? root : 'abc1234';
      if (args[0] === 'ls-files') return 'x.ts\nx.test.ts\n';
      if (args.includes('--name-only')) return 'x.ts\nx.test.ts\n';
      return '@@ -2 +2 @@\n-  return a > -1;\n+  return a >= 0;\n';
    },
    test: (files) => {
      const text = readFileSync(join(root, 'x.ts'), 'utf8');
      seen.push(`${files.join(',')}:${text.split('\n')[1]?.trim()}`);
      return !text.includes('a > 0');
    },
    typecheck: () => true,
    ...over,
  };
  const command = new MutateCommand(root, '0.23.1', runner, {
    now: () => 0,
    today: () => '2026-12-15',
  });
  return { root, seen, command };
}

describe('MutateCommand', () => {
  test('мутанты изменённых строк против base, тесты файла; файл восстановлен', async () => {
    const { root, seen, command } = setup();
    const done = await command.run(['--base', 'main']);
    expect(done.ok).toBe(true);
    expect(seen).toEqual(['x.test.ts:return a > 0;']);
    expect(readFileSync(join(root, 'x.ts'), 'utf8')).toBe(SOURCE);
    expect(done.out).toContain(
      'Мутантов — 1: убито 1, выжило 0, отсеяно типами 0; 0.0 с.',
    );
  });

  test('без выживших — без таблицы и без строки о типах', async () => {
    const { command } = setup();
    const done = await command.run([]);
    expect(done.out?.join('\n')).not.toContain('| Место');
    expect(done.out?.join('\n')).not.toContain('Проверка типов');
  });

  test('выживший без --strict — ok; файлы аргументами — вместо диффа имён', async () => {
    const { command } = setup({ test: () => true });
    const named = setup({
      test: () => true,
      git: (args) =>
        args.includes('--name-only')
          ? ''
          : args[0] === 'ls-files'
            ? 'x.ts\nx.test.ts\n'
            : args[0] === 'rev-parse'
              ? ''
              : '@@ -2 +2 @@\n',
    }).command;
    expect((await command.run([])).ok).toBe(true);
    expect((await named.run(['x.ts'])).out).toContain(
      'Мутантов — 1: убито 0, выжило 1, отсеяно типами 0; 0.0 с.',
    );
  });

  test('мутант файла снят до мутантов следующего файла', async () => {
    const seen: string[] = [];
    const { root, command } = setup({
      git: (args) =>
        args[0] === 'rev-parse'
          ? ''
          : args[0] === 'ls-files'
            ? 'x.ts\nx.test.ts\ny.ts\ny.test.ts\n'
            : '@@ -2 +2 @@\n',
      test: (files) => {
        seen.push(
          `${files[0]}:${readFileSync(join(root, 'x.ts'), 'utf8').split('\n')[1]?.trim()}`,
        );
        return false;
      },
    });
    writeFileSync(join(root, 'y.ts'), SOURCE);
    await command.run(['x.ts', 'y.ts']);
    expect(seen).toEqual([
      'x.test.ts:return a > 0;',
      'y.test.ts:return a >= 0;',
    ]);
  });

  test('выживший — строкой таблицы; --strict — не ok', async () => {
    const { command } = setup({ test: () => true });
    const done = await command.run(['--strict']);
    expect(done.ok).toBe(false);
    expect(done.out).toContain('| x.ts:2 | >= → > | `return a > 0;` | |');
  });

  test('выживший, который не собирается, — отсеян типами', async () => {
    const { command } = setup({ test: () => true, typecheck: () => false });
    const done = await command.run(['--strict']);
    expect(done.ok).toBe(true);
    expect(done.out).toContain(
      'Мутантов — 1: убито 0, выжило 0, отсеяно типами 1; 0.0 с.',
    );
  });

  test('нет tsc — проверка типов не шла, выживший остаётся выжившим', async () => {
    const { command } = setup({ test: () => true, typecheck: () => undefined });
    const done = await command.run([]);
    expect(done.out).toContain(
      'Мутантов — 1: убито 0, выжило 1, отсеяно типами 0; 0.0 с.',
    );
    expect(done.out).toContain('Проверка типов не шла: нет `tsc` в проекте.');
  });

  test('файл без тестов — строкой «нет связанных тестов»; --tests добавляет тесты', async () => {
    const { command } = setup({
      git: (args) =>
        args[0] === 'rev-parse'
          ? args[1] === '--show-toplevel'
            ? ''
            : 'abc1234'
          : args[0] === 'ls-files' || args.includes('--name-only')
            ? 'x.ts\n'
            : '@@ -2 +2 @@\n',
    });
    expect((await command.run([])).out).toContain(
      '- x.ts — нет связанных тестов (`--tests`)',
    );
    expect((await command.run(['--tests', 'y.test.ts'])).out).toContain(
      'Мутантов — 1: убито 1, выжило 0, отсеяно типами 0; 0.0 с.',
    );
  });

  test('--report: файл заводится с шапкой, строка дописывается каждым прогоном', async () => {
    const { root, command } = setup({ test: () => true });
    await command.run(['--report', 'work/mutations.md']);
    await command.run(['--report', 'work/mutations.md']);
    const text = readFileSync(join(root, 'work/mutations.md'), 'utf8');
    expect(text).toStartWith('# Мутации\n');
    const rows = text.split('\n').filter((row) => row.startsWith('| 2026'));
    expect(rows).toEqual([
      '| 2026-12-15 | abc1234 | main | 1 | 0 | 1 | 0 |  |  | 0.0 | 0.23.1 |',
      '| 2026-12-15 | abc1234 | main | 1 | 0 | 1 | 0 |  |  | 0.0 | 0.23.1 |',
    ]);
  });

  test('строка отчёта названа; обработчики сигналов сняты после прогона', async () => {
    const { command } = setup();
    const before =
      process.listenerCount('SIGINT') + process.listenerCount('SIGTERM');
    expect((await command.run(['--report', 'work/m.md'])).out).toContain(
      'Строка отчёта — work/m.md',
    );
    expect(
      process.listenerCount('SIGINT') + process.listenerCount('SIGTERM'),
    ).toBe(before);
  });

  test('неизвестный флаг — справка', async () => {
    const { command } = setup();
    expect(await command.run(['--bad'])).toMatchObject({
      ok: false,
      usage: true,
    });
  });

  test('тест упал — файл всё равно восстановлен', async () => {
    const { root, command } = setup({
      test: () => {
        throw new Error('сбой запуска');
      },
    });
    await expect(command.run([])).rejects.toThrow('сбой запуска');
    expect(readFileSync(join(root, 'x.ts'), 'utf8')).toBe(SOURCE);
  });
});

describe('ProcessRunner', () => {
  const dir = () => mkdtempSync(join(tmpdir(), 'dmg-mutate-run-'));

  test('tsc проекта: нет — undefined; есть — код выхода `tsc --noEmit`', async () => {
    const root = dir();
    expect(await new ProcessRunner(root).typecheck()).toBe(undefined);
    mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
    const tsc = join(root, 'node_modules/.bin/tsc');
    writeFileSync(tsc, '#!/bin/sh\n[ "$1" = --noEmit ] && [ ! -e broken ]\n');
    chmodSync(tsc, 0o755);
    expect(await new ProcessRunner(root).typecheck()).toBe(true);
    writeFileSync(join(root, 'broken'), '');
    expect(await new ProcessRunner(root).typecheck()).toBe(false);
  });

  test('bun test — только названные файлы; git — stdout', async () => {
    const root = dir();
    const body = (ok: boolean) =>
      `import { expect, test } from 'bun:test';\ntest('t', () => expect(${ok}).toBe(true));\n`;
    writeFileSync(join(root, 'ok.test.ts'), body(true));
    writeFileSync(join(root, 'bad.test.ts'), body(false));
    const runner = new ProcessRunner(root);
    expect(await runner.test(['ok.test.ts'])).toBe(true);
    expect(await runner.test(['bad.test.ts'])).toBe(false);
    expect(runner.git(['--version'])).toStartWith('git version');
  }, 30_000);
});
