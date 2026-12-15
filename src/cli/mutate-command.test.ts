import { describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type GitResult,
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

const ok = (out: string): GitResult => ({ code: 0, out });

/**
 * Проект во временном каталоге и подменённый запуск: каталог прогона — сам
 * проект, git отдаёт дифф строки 2, тест «ловит» мутанта, только если в
 * файле `a > 0`.
 */
function setup(over: Partial<MutateRunner> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dmg-mutate-'));
  writeFileSync(join(root, 'x.ts'), SOURCE);
  const line = () =>
    readFileSync(join(root, 'x.ts'), 'utf8').split('\n')[1]?.trim();
  const seen: string[] = [];
  const cleaned: string[] = [];
  const runner: MutateRunner = {
    git: (args) => {
      if (args[0] === 'rev-parse') {
        return ok(args[1] === '--show-toplevel' ? root : 'abc1234');
      }
      if (args[0] === 'ls-files') return ok('x.ts\nx.test.ts\n');
      if (args.includes('--name-only')) return ok('x.ts\nx.test.ts\n');
      return ok('@@ -2 +2 @@\n-  return a > -1;\n+  return a >= 0;\n');
    },
    prepare: () => root,
    cleanup: (dir) => {
      cleaned.push(dir);
    },
    test: (_dir, files) => {
      seen.push(`${files.join(',')}:${line()}`);
      return line() !== 'return a > 0;';
    },
    typecheck: () => true,
    ...over,
  };
  const command = new MutateCommand(root, '0.23.1', runner, {
    now: () => 0,
    today: () => '2026-12-15',
  });
  return { root, seen, cleaned, line, command };
}

describe('MutateCommand', () => {
  test('тесты файла без мутаций, затем мутанты изменённых строк; файл восстановлен, каталог прогона снят', async () => {
    const { root, seen, cleaned, command } = setup();
    const done = await command.run(['--base', 'main']);
    expect(done.ok).toBe(true);
    expect(done.out?.[0]).toBe('## Мутации: изменённые строки против main');
    expect(seen).toEqual([
      'x.test.ts:return a >= 0;',
      'x.test.ts:return a > 0;',
    ]);
    expect(readFileSync(join(root, 'x.ts'), 'utf8')).toBe(SOURCE);
    expect(cleaned).toEqual([root]);
    expect(done.out).toContain(
      'Мутантов — 1: убито 1, выжило 0, отсеяно типами 0; 0.0 с.',
    );
  });

  test('без выживших — без таблицы и без строки о типах', async () => {
    const done = await setup().command.run([]);
    expect(done.out?.join('\n')).not.toContain('| Место');
    expect(done.out?.join('\n')).not.toContain('Проверка типов');
  });

  test('не git, нет базы — отказ с подсказкой, не «0 мутантов»', async () => {
    const outside = setup({ git: () => ({ code: 128, out: '' }) }).command;
    expect(await outside.run(['--strict'])).toMatchObject({ ok: false });
    expect((await outside.run([])).messages[0]).toContain('не репозиторий git');
    const { root: listedRoot, command: unlisted } = setup({
      git: (args) =>
        args[0] === 'ls-files'
          ? { code: 128, out: '' }
          : ok(args[0] === 'rev-parse' ? listedRoot : ''),
    });
    expect((await unlisted.run([])).messages).toEqual([
      'dmg-core mutate: git ls-files --cached --others --exclude-standard — ошибка',
    ]);
    const { root, command } = setup({
      git: (args) =>
        args[1] === '--verify'
          ? { code: 1, out: '' }
          : ok(args[0] === 'rev-parse' ? root : ''),
    });
    expect(await command.run(['--base', 'mian'])).toEqual({
      ok: false,
      messages: [
        'dmg-core mutate: нет базы «mian» — назови её: --base <ветка или коммит>',
      ],
    });
  });

  test('тесты красные до мутаций — файл пропущен, мутантов нет', async () => {
    const { command } = setup({ test: () => false });
    const done = await command.run(['--strict']);
    expect(done.out).toContain(
      '- x.ts — тесты красные до мутаций: файл пропущен',
    );
    expect(done.out).toContain(
      'Мутантов — 0: убито 0, выжило 0, отсеяно типами 0; 0.0 с.',
    );
  });

  test('выживший без --strict — ok; файлы аргументами — от cwd, вместо диффа имён', async () => {
    expect((await setup({ test: () => true }).command.run([])).ok).toBe(true);
    const { root, command } = setup({
      test: () => true,
      git: (args) =>
        args.includes('--name-only')
          ? ok('')
          : ok(
              args[0] === 'rev-parse'
                ? root
                : args[0] === 'ls-files'
                  ? 'x.ts\nx.test.ts\n'
                  : '@@ -2 +2 @@\n',
            ),
    });
    expect((await command.run([join(root, 'x.ts')])).out).toContain(
      'Мутантов — 1: убито 0, выжило 1, отсеяно типами 0; 0.0 с.',
    );
  });

  test('--all — все строки файла, без диффа строк', async () => {
    const { root, command } = setup({
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? root
            : args[0] === 'ls-files'
              ? 'x.ts\nx.test.ts\n'
              : '',
        ),
    });
    const all = await command.run([
      '--all',
      '--report',
      'm.md',
      join(root, 'x.ts'),
    ]);
    expect(all.out?.[0]).toBe('## Мутации: все строки файлов');
    expect(all.out).toContain(
      'Мутантов — 1: убито 1, выжило 0, отсеяно типами 0; 0.0 с.',
    );
    expect(readFileSync(join(root, 'm.md'), 'utf8')).toContain(
      '| все строки | 1 | 1 | 0 | 0 |',
    );
    expect((await command.run([join(root, 'x.ts')])).out).toContain(
      'Мутантов — 0: убито 0, выжило 0, отсеяно типами 0; 0.0 с.',
    );
  });

  test('мутант файла снят до мутантов следующего файла', async () => {
    const { root, seen, command } = setup({
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? root
            : args[0] === 'ls-files'
              ? 'x.ts\nx.test.ts\ny.ts\ny.test.ts\n'
              : '@@ -2 +2 @@\n',
        ),
    });
    writeFileSync(join(root, 'y.ts'), SOURCE);
    await command.run([join(root, 'x.ts'), join(root, 'y.ts')]);
    expect(seen).toEqual([
      'x.test.ts:return a >= 0;',
      'x.test.ts:return a > 0;',
      'y.test.ts:return a >= 0;',
      'y.test.ts:return a >= 0;',
    ]);
  });

  test('выживший — строкой таблицы, `|` экранирован; --strict — не ok', async () => {
    const { root, command } = setup({ test: () => true });
    writeFileSync(join(root, 'x.ts'), SOURCE.replace('a >= 0', 'a >= 0 || b'));
    const done = await command.run(['--strict']);
    expect(done.ok).toBe(false);
    expect(done.out).toContain(
      '| x.ts:2 | >= → > | `return a > 0 \\|\\| b;` | |',
    );
  });

  test('выживший, который не собирается, — отсеян типами', async () => {
    const { command } = setup({
      test: () => true,
      typecheck: (dir) =>
        readFileSync(join(dir, 'x.ts'), 'utf8').includes('a >= 0'),
    });
    const done = await command.run(['--strict']);
    expect(done.ok).toBe(true);
    expect(done.out).toContain(
      'Мутантов — 1: убито 0, выжило 0, отсеяно типами 1; 0.0 с.',
    );
  });

  test('выживший собирается — выжил; tsc без мутаций — один раз, мутант после него — тот же', async () => {
    const files: string[] = [];
    const { command } = setup({
      test: () => true,
      typecheck: (dir) => {
        const text = readFileSync(join(dir, 'x.ts'), 'utf8');
        files.push(text);
        return text === SOURCE || text === SOURCE.replace('a >= 0', 'a > 0');
      },
    });
    const done = await command.run([]);
    expect(done.out).toContain(
      'Мутантов — 1: убито 0, выжило 1, отсеяно типами 0; 0.0 с.',
    );
    expect(files).toEqual([SOURCE, SOURCE.replace('a >= 0', 'a > 0')]);
  });

  test('tsc красный до мутаций — отсева нет, выживший остаётся выжившим', async () => {
    const { command } = setup({ test: () => true, typecheck: () => false });
    const done = await command.run(['--strict']);
    expect(done.ok).toBe(false);
    expect(done.out).toContain(
      'Проверка типов не шла: `tsc` красный до мутаций.',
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
    const { root, command } = setup({
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? args[1] === '--show-toplevel'
              ? root
              : 'abc1234'
            : args[0] === 'ls-files' || args.includes('--name-only')
              ? 'x.ts\n'
              : '@@ -2 +2 @@\n',
        ),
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
    const count = () =>
      ['SIGINT', 'SIGTERM', 'SIGHUP'].reduce(
        (n, s) => n + process.listenerCount(s),
        0,
      );
    const before = count();
    expect((await command.run(['--report', 'work/m.md'])).out).toContain(
      'Строка отчёта — work/m.md',
    );
    expect(count()).toBe(before);
  });

  test('неизвестный флаг — справка', async () => {
    expect(await setup().command.run(['--bad'])).toMatchObject({
      ok: false,
      usage: true,
    });
  });

  test('тест упал — файл восстановлен, каталог прогона снят', async () => {
    let calls = 0;
    const { root, cleaned, command } = setup({
      test: () => {
        calls += 1;
        if (calls > 1) throw new Error('сбой запуска');
        return true;
      },
    });
    await expect(command.run([])).rejects.toThrow('сбой запуска');
    expect(readFileSync(join(root, 'x.ts'), 'utf8')).toBe(SOURCE);
    expect(cleaned).toEqual([root]);
  });
});

describe('ProcessRunner', () => {
  const dir = () => mkdtempSync(join(tmpdir(), 'dmg-mutate-run-'));

  test('копия проекта: файлы списка, node_modules ссылкой на любой глубине; снимается', () => {
    const root = dir();
    mkdirSync(join(root, 'a/node_modules/p'), { recursive: true });
    mkdirSync(join(root, 'b/node_modules'), { recursive: true });
    mkdirSync(join(root, '.cache/node_modules'), { recursive: true });
    mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
    writeFileSync(join(root, 'a/x.ts'), 'x');
    writeFileSync(join(root, 'a/node_modules/p/i.ts'), 'p');
    const runner = new ProcessRunner(root);
    const copy = runner.prepare(root, ['a/x.ts', 'gone.ts']);
    expect(readFileSync(join(copy, 'a/x.ts'), 'utf8')).toBe('x');
    expect(readFileSync(join(copy, 'a/node_modules/p/i.ts'), 'utf8')).toBe('p');
    expect(existsSync(join(copy, 'node_modules/.bin'))).toBe(true);
    expect(existsSync(join(copy, 'b/node_modules'))).toBe(true);
    expect(existsSync(join(copy, '.cache'))).toBe(false);
    writeFileSync(join(copy, 'a/x.ts'), 'мутант');
    expect(readFileSync(join(root, 'a/x.ts'), 'utf8')).toBe('x');
    runner.cleanup(copy);
    expect(existsSync(copy)).toBe(false);
    expect(existsSync(join(root, 'a/node_modules/p/i.ts'))).toBe(true);
  });

  test('tsc проекта: нет — undefined; есть — код выхода `tsc --noEmit`', async () => {
    const root = dir();
    const runner = new ProcessRunner(root);
    expect(await runner.typecheck(root)).toBe(undefined);
    mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
    const tsc = join(root, 'node_modules/.bin/tsc');
    writeFileSync(tsc, '#!/bin/sh\n[ "$1" = --noEmit ] && [ ! -e broken ]\n');
    chmodSync(tsc, 0o755);
    expect(await runner.typecheck(root)).toBe(true);
    writeFileSync(join(root, 'broken'), '');
    expect(await runner.typecheck(root)).toBe(false);
  });

  test('bun test — только названные файлы; git — код и stdout', async () => {
    const root = dir();
    const body = (pass: boolean) =>
      `import { expect, test } from 'bun:test';\ntest('t', () => expect(${pass}).toBe(true));\n`;
    writeFileSync(join(root, 'ok.test.ts'), body(true));
    writeFileSync(join(root, 'bad.test.ts'), body(false));
    const runner = new ProcessRunner(root);
    expect(await runner.test(root, ['ok.test.ts'])).toBe(true);
    expect(await runner.test(root, ['bad.test.ts'])).toBe(false);
    expect(runner.git(['--version'])).toMatchObject({ code: 0 });
    expect(runner.git(['--version']).out).toStartWith('git version');
    expect(runner.git(['no-such-command']).code).not.toBe(0);
  }, 30_000);
});
