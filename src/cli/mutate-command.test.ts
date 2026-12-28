import { afterEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { ModuleLinks } from './mutate/module-links';
import {
  type GitResult,
  MutateCommand,
  type MutateRunner,
  ProcessRunner,
  type RunLimits,
} from './mutate-command';

const SOURCE = [
  'export function ok(a: number) {',
  '  return a >= 0;',
  '}',
  '',
].join('\n');

const ok = (out: string): GitResult => ({ code: 0, out });
const WIDE = { ms: 300_000, bytes: Number.POSITIVE_INFINITY };
const MB = 1024 * 1024;
/** Связи подмены: файл `yes` импортирует `path` */
const imported = (yes: boolean, path: string): ModuleLinks => ({
  imports: yes ? [{ path, names: '*' }] : [],
});

/** Временные каталоги теста — снимаются после него */
const made: string[] = [];
const temp = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of made.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

/**
 * Проект во временном каталоге и подменённый запуск: каталог прогона — сам
 * проект, git отдаёт дифф строки 2, тест «ловит» мутанта, только если в
 * файле `a > 0`.
 */
function setup(over: Partial<MutateRunner> = {}, now: () => number = () => 0) {
  const root = temp('dmg-mutate-test-');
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
      if (args.includes('--cached')) return ok('x.ts\nx.test.ts\n');
      if (args.includes('--name-only')) return ok('x.ts\nx.test.ts\n');
      return ok('@@ -2 +2 @@\n-  return a > -1;\n+  return a >= 0;\n');
    },
    prepare: () => root,
    cleanup: (dir) => {
      cleaned.push(dir);
    },
    test: (_dir, files) => {
      seen.push(`${files.join(',')}:${line()}`);
      return line() !== 'return a > 0;' ? 'зелёные' : 'красные';
    },
    // Прогон без мутаций — тот же `test`: счёт прогонов один.
    baseline: async (dir, files) => ({
      run: await runner.test(dir, files, WIDE),
      peak: 0,
    }),
    typecheck: () => true,
    links: () => ({ imports: [] }),
    ...over,
  };
  const command = new MutateCommand(root, '0.23.1', runner, {
    now,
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
        args.includes('--cached')
          ? { code: 128, out: '' }
          : ok(args[0] === 'rev-parse' ? listedRoot : ''),
    });
    expect((await unlisted.run([])).messages).toEqual([
      'dmg-core mutate: git ls-files --full-name --cached --others --exclude-standard — ошибка',
    ]);
    const { root, command } = setup({
      git: (args) =>
        args[1] === '--verify'
          ? { code: 1, out: '' }
          : ok(args[0] === 'rev-parse' ? root : ''),
    });
    const refused = {
      ok: false,
      messages: [
        'dmg-core mutate: нет базы «mian» — назови её: --base <ветка или коммит>',
      ],
    };
    expect(await command.run(['--base', 'mian'])).toEqual(refused);
    // Файлы без --all и --all без файлов — изменённые строки, база нужна.
    expect(await command.run(['--base', 'mian', 'x.ts'])).toEqual(refused);
    expect(await command.run(['--base', 'mian', '--all'])).toEqual(refused);
  });

  test('тесты красные до мутаций — файл пропущен, мутантов нет; без тестов по графу — один прогон', async () => {
    const runs: string[][] = [];
    const { command } = setup({
      test: (_dir, files) => {
        runs.push([...files]);
        return 'красные';
      },
    });
    const done = await command.run(['--strict']);
    expect(runs).toEqual([['x.test.ts']]);
    expect(done.out).toContain(
      '- x.ts — тесты красные до мутаций: файл пропущен',
    );
    expect(done.out).toContain(
      'Мутантов — 0: убито 0, выжило 0, отсеяно типами 0; 0.0 с.',
    );
  });

  test('выживший без --strict — ok; файлы аргументами — от cwd, вместо диффа имён', async () => {
    expect((await setup({ test: () => 'зелёные' }).command.run([])).ok).toBe(
      true,
    );
    const { root, command } = setup({
      test: () => 'зелёные',
      git: (args) =>
        args.includes('--name-only')
          ? ok('')
          : ok(
              args[0] === 'rev-parse'
                ? root
                : args.includes('--cached')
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
            : args.includes('--cached')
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

  test('--all с файлами — база не нужна; без --all изменённое — от общего предка базы и HEAD', async () => {
    const calls: string[] = [];
    const { root, command } = setup({
      git: (args) => {
        calls.push(args.join(' '));
        if (args[1] === '--verify') return { code: 1, out: '' };
        if (args[0] === 'merge-base') return ok('f00d\n');
        return ok(
          args[0] === 'rev-parse'
            ? root
            : args.includes('--cached')
              ? 'x.ts\nx.test.ts\n'
              : '@@ -2 +2 @@\n',
        );
      },
    });
    expect((await command.run(['--all', 'x.ts'])).ok).toBe(true);
    expect((await command.run([])).ok).toBe(false);
    calls.length = 0;
    const based = setup({
      git: (args) => {
        calls.push(args.join(' '));
        if (args[0] === 'merge-base') return ok('f00d\n');
        return ok(
          args[0] === 'rev-parse'
            ? based.root
            : args.includes('--cached')
              ? 'x.ts\nx.test.ts\n'
              : args.includes('--name-only')
                ? 'x.ts\n'
                : '@@ -2 +2 @@\n',
        );
      },
    });
    await based.command.run([]);
    expect(calls).toContain('merge-base main HEAD');
    expect(calls).toContain('diff --name-only --diff-filter=d f00d -- .');
    expect(calls).toContain('diff -U0 f00d -- :(top)x.ts');
  });

  test('запуск из подкаталога: тесты — в нём внутри копии, пути — от него, отчёт — от него', async () => {
    const root = temp('dmg-mutate-test-');
    mkdirSync(join(root, 'pkg'));
    writeFileSync(join(root, 'pkg/x.ts'), SOURCE);
    const runs: string[] = [];
    const runner: MutateRunner = {
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? root
            : args.includes('--cached')
              ? 'pkg/x.ts\npkg/x.test.ts\n'
              : args.includes('--name-only')
                ? 'pkg/x.ts\n'
                : '@@ -2 +2 @@\n',
        ),
      prepare: () => root,
      cleanup: () => {},
      test: (dir, files) => {
        runs.push(`${dir}:${files.join(',')}`);
        return 'зелёные';
      },
      baseline: () => ({ run: 'зелёные', peak: 0 }),
      typecheck: () => true,
      links: () => ({ imports: [] }),
    };
    const command = new MutateCommand(join(root, 'pkg'), '0.23.1', runner);
    const done = await command.run([
      '--report',
      'm.md',
      '--tests',
      'other.test.ts',
    ]);
    expect(done.out).toContain('| pkg/x.ts:2 | >= → > | `return a > 0;` | |');
    expect(runs[0]).toBe(`${join(root, 'pkg')}:x.test.ts,other.test.ts`);
    expect(existsSync(join(root, 'pkg/m.md'))).toBe(true);
  });

  test('мутант файла снят до мутантов следующего файла', async () => {
    const { root, seen, command } = setup({
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? root
            : args.includes('--cached')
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
    const { root, command } = setup({ test: () => 'зелёные' });
    writeFileSync(join(root, 'x.ts'), SOURCE.replace('a >= 0', 'a >= 0 || b'));
    const done = await command.run(['--strict']);
    expect(done.ok).toBe(false);
    expect(done.out).toContain(
      '| x.ts:2 | >= → > | `return a > 0 \\|\\| b;` | |',
    );
  });

  test('выживший, который не собирается, — отсеян типами', async () => {
    const { command } = setup({
      test: () => 'зелёные',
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
      test: () => 'зелёные',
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
    const { command } = setup({
      test: () => 'зелёные',
      typecheck: () => false,
    });
    const done = await command.run(['--strict']);
    expect(done.ok).toBe(false);
    expect(done.out).toContain(
      'Проверка типов не шла: `tsc` красный до мутаций.',
    );
  });

  test('нет tsc — проверка типов не шла, выживший остаётся выжившим', async () => {
    const { command } = setup({
      test: () => 'зелёные',
      typecheck: () => undefined,
    });
    const done = await command.run([]);
    expect(done.out).toContain(
      'Мутантов — 1: убито 0, выжило 1, отсеяно типами 0; 0.0 с.',
    );
    expect(done.out).toContain('Проверка типов не шла: нет `tsc` в проекте.');
  });

  test('тесты — по имени, затем держащие файл через импорты; новый файл вне git — все строки', async () => {
    const asked: string[][] = [];
    const { root, seen, command } = setup({
      git: (args) => {
        asked.push([...args]);
        if (args[0] === 'rev-parse')
          return ok(args[1] === '--show-toplevel' ? root : 'abc1234');
        if (args[0] === 'ls-files')
          return ok(
            args.includes('--cached')
              ? 'x.ts\nx.test.ts\ny.test.ts\nz.test.ts\n'
              : 'x.ts\n',
          );
        if (args.includes('--name-only')) return ok('');
        return ok('');
      },
      links: (file) =>
        imported(file === join(root, 'y.test.ts'), join(root, 'x.ts')),
    });
    const done = await command.run(['--base', 'main']);
    expect(seen).toEqual([
      'x.test.ts,y.test.ts:return a >= 0;',
      'x.test.ts,y.test.ts:return a > 0;',
    ]);
    expect(done.out).toContain(
      'Мутантов — 1: убито 1, выжило 0, отсеяно типами 0; 0.0 с.',
    );
    expect(asked.some((a) => a.includes('-U0'))).toBe(false);
  });

  test('пробы работы (`work/works/<работа>/probes`) — не код и не тесты прогона: пропуск назван, `--strict` не краснит; `work/probes` вне записи работы — обычный код; названный файл — мутирует', async () => {
    const probe = 'work/works/w/probes/p.ts';
    const probeTest = 'pkg/work/works/w/probes/y.test.ts';
    const fresh = 'pkg/work/works/w/probes/new.ts';
    const own = 'src/work/probes/health.ts';
    const ownTest = 'src/work/probes/health.test.ts';
    const { root, seen, command } = setup({
      git: (args) => {
        if (args[0] === 'rev-parse')
          return ok(args[1] === '--show-toplevel' ? root : 'abc1234');
        if (args[0] === 'ls-files')
          return ok(
            args.includes('--cached')
              ? `x.ts\nx.test.ts\n${own}\n${ownTest}\n${probe}\n${probeTest}\n${fresh}\n`
              : `${fresh}\nnote.md\n`,
          );
        if (args.includes('--name-only')) return ok(`${probe}\nx.ts\n${own}\n`);
        return ok('@@ -2 +2 @@\n');
      },
      links: (file) => imported(file.endsWith('y.test.ts'), join(root, 'x.ts')),
    });
    mkdirSync(dirname(join(root, own)), { recursive: true });
    writeFileSync(join(root, own), SOURCE);
    const done = await command.run(['--base', 'main']);
    expect(seen).toEqual([
      'x.test.ts:return a >= 0;',
      'x.test.ts:return a > 0;',
      `${ownTest}:return a >= 0;`,
      `${ownTest}:return a >= 0;`,
    ]);
    expect(done.out).toContain(`- ${probe} — проба работы: не мутируется`);
    expect(done.out).toContain(`- ${fresh} — проба работы: не мутируется`);
    const text = done.out?.join('\n');
    expect(text).not.toContain('note.md');
    expect(text).not.toContain('y.test.ts');
    mkdirSync(dirname(join(root, probe)), { recursive: true });
    writeFileSync(join(root, probe), SOURCE);
    const named = await command.run([probe]);
    expect(named.out).toContain(
      `- ${probe} — нет связанных тестов (\`--tests\`)`,
    );
    expect(named.out?.join('\n')).not.toContain('проба работы');
  });

  test('помощники тестов и фикстуры из изменённых и вне git — не код: пропуск назван; названный файл — мутирует', async () => {
    const kit = 'a.test-kit.ts';
    const fixture = 'b.fixture.tsx';
    const { root, seen, command } = setup({
      git: (args) => {
        if (args[0] === 'rev-parse')
          return ok(args[1] === '--show-toplevel' ? root : 'abc1234');
        if (args[0] === 'ls-files')
          return ok(
            args.includes('--cached')
              ? `${kit}\n${fixture}\nx.ts\nx.test.ts\n`
              : `${fixture}\n`,
          );
        if (args.includes('--name-only')) return ok(`${kit}\nx.ts\n`);
        return ok('@@ -2 +2 @@\n');
      },
    });
    writeFileSync(join(root, kit), SOURCE);
    const done = await command.run(['--strict', '--report', 'work/m.md']);
    expect(done.out).toContain(`- ${kit} — помощник тестов: не мутируется`);
    expect(done.out).toContain(`- ${fixture} — помощник тестов: не мутируется`);
    expect(seen).toHaveLength(2);
    expect(readFileSync(join(root, 'work/m.md'), 'utf8')).not.toContain(
      'пропущено',
    );
    const named = await command.run([kit, '--tests', 'x.test.ts']);
    expect(named.out?.join('\n')).not.toContain('помощник');
    expect(seen.length).toBeGreaterThan(2);
  });

  test('только проба в изменённых — мутантов 0, пропуск назван, `--strict` — ok', async () => {
    const probe = 'work/works/w/probes/p.ts';
    const { root, command } = setup({
      git: (args) => {
        if (args[0] === 'rev-parse')
          return ok(args[1] === '--show-toplevel' ? root : 'abc1234');
        if (args.includes('--cached')) return ok(`${probe}\n`);
        return ok(args.includes('--name-only') ? `${probe}\n` : '');
      },
    });
    const done = await command.run(['--strict']);
    expect(done.ok).toBe(true);
    expect(done.out).toContain(`- ${probe} — проба работы: не мутируется`);
  });

  test('тесты только по графу и красные — файл пропущен; пустой набор не гоняется (`bun test` без файлов — весь набор)', async () => {
    const runs: string[][] = [];
    const { root, command } = setup({
      git: (args) => {
        if (args[0] === 'rev-parse')
          return ok(args[1] === '--show-toplevel' ? root : 'abc1234');
        if (args[0] === 'ls-files')
          return ok(args.includes('--cached') ? 'x.ts\ny.test.ts\n' : '');
        if (args.includes('--name-only')) return ok('x.ts\n');
        return ok('@@ -2 +2 @@\n');
      },
      links: (file) =>
        imported(file === join(root, 'y.test.ts'), join(root, 'x.ts')),
      test: (_dir, files) => {
        runs.push([...files]);
        return 'красные';
      },
    });
    const done = await command.run(['--base', 'main']);
    expect(runs).toEqual([['y.test.ts']]);
    expect(done.out).toContain(
      '- x.ts — тесты по графу красные до мутаций, по имени тестов нет: файл пропущен',
    );
  });

  test('корень репо под ссылкой — граф по реальным путям (резолвер отдаёт реальные)', async () => {
    const real = temp('dmg-mutate-real-');
    writeFileSync(join(real, 'x.ts'), SOURCE);
    const link = join(temp('dmg-mutate-link-'), 'repo');
    symlinkSync(real, link);
    const seen: string[] = [];
    const runner: MutateRunner = {
      git: (args) =>
        args[0] === 'rev-parse'
          ? ok(args[1] === '--show-toplevel' ? link : 'abc1234')
          : args[0] === 'ls-files'
            ? ok(args.includes('--cached') ? 'x.ts\ny.test.ts\n' : '')
            : args.includes('--name-only')
              ? ok('x.ts\n')
              : ok('@@ -2 +2 @@\n'),
      prepare: () => link,
      cleanup: () => {},
      test: () => 'зелёные',
      baseline: (_dir, files) => {
        seen.push(files.join(','));
        return { run: 'зелёные', peak: 0 };
      },
      typecheck: () => true,
      links: (file) =>
        imported(
          realpathSync(file) === join(real, 'y.test.ts'),
          join(real, 'x.ts'),
        ),
    };
    writeFileSync(join(real, 'y.test.ts'), '');
    const command = new MutateCommand(link, '0.26.0', runner, {
      now: () => 0,
      today: () => '2026-12-18',
    });
    await command.run(['--base', 'main']);
    expect(seen[0]).toBe('y.test.ts');
  });

  test('тесты по графу красные до мутаций — файл идёт с тестами по имени, строкой об этом', async () => {
    const { root, seen, command } = setup({
      git: (args) => {
        if (args[0] === 'rev-parse')
          return ok(args[1] === '--show-toplevel' ? root : 'abc1234');
        if (args[0] === 'ls-files')
          return ok(
            args.includes('--cached') ? 'x.ts\nx.test.ts\ny.test.ts\n' : '',
          );
        if (args.includes('--name-only')) return ok('x.ts\n');
        return ok('@@ -2 +2 @@\n');
      },
      links: (file) =>
        imported(file === join(root, 'y.test.ts'), join(root, 'x.ts')),
      test: (_dir, files) => {
        const text = readFileSync(join(root, 'x.ts'), 'utf8').split('\n')[1];
        seen.push(`${files.join(',')}:${text?.trim()}`);
        return !files.includes('y.test.ts') && text?.trim() !== 'return a > 0;'
          ? 'зелёные'
          : 'красные';
      },
    });
    const done = await command.run(['--base', 'main']);
    expect(seen).toEqual([
      'x.test.ts,y.test.ts:return a >= 0;',
      'x.test.ts:return a >= 0;',
      'x.test.ts:return a > 0;',
    ]);
    expect(done.out).toContain(
      '- x.ts — тесты по графу красные до мутаций: только по имени и `--tests`',
    );
    expect(done.out).toContain(
      'Мутантов — 1: убито 1, выжило 0, отсеяно типами 0; 0.0 с.',
    );
  });

  test('файл без тестов — строкой «нет связанных тестов»; --tests добавляет тесты', async () => {
    const { root, command } = setup({
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? args[1] === '--show-toplevel'
              ? root
              : 'abc1234'
            : args.includes('--cached') || args.includes('--name-only')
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
    const { root, command } = setup({ test: () => 'зелёные' });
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

  /** Строки отчёта и заметки: файл в `work/m.md` проекта стенда */
  const report = (root: string, ...lines: string[]) => {
    mkdirSync(join(root, 'work'), { recursive: true });
    writeFileSync(join(root, 'work/m.md'), `${lines.join('\n')}\n`);
  };
  const HEAD = [
    '# Мутации',
    '',
    '| Дата | Коммит | База | Мутантов | Убито | Выжило | Отсеяно типами | Ложных | Пробелы | Время, с | dmg-core |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  const ROW =
    '| 2026-12-15 | abc1234 | main | 1 | 0 | 1 | 0 |  |  | 0.0 | 0.23.1 |';
  const read = (root: string) =>
    readFileSync(join(root, 'work/m.md'), 'utf8').trimEnd().split('\n');

  test('--report: заметка под таблицей — строка встаёт после последней строки, заметка ниже', async () => {
    const { root, command } = setup({ test: () => 'зелёные' });
    const old =
      '| 2026-12-14 | 0000000 | main | 3 | 3 | 0 | 0 | 0 | 0 | 1.0 | 0.23.1 |';
    report(root, ...HEAD, old, '', 'Шум: выживший — равносилен.');
    await command.run(['--report', 'work/m.md']);
    expect(read(root)).toEqual([
      ...HEAD,
      old,
      ROW,
      '',
      'Шум: выживший — равносилен.',
    ]);
  });

  test('--report: строки перемежаются заметками (форма dmg-ui) — после последней строки', async () => {
    const { root, command } = setup({ test: () => 'зелёные' });
    const a =
      '| 2026-12-13 | 1111111 | main | 1 | 1 | 0 | 0 | 0 | 0 | 1.0 | 0.23.1 |';
    const b =
      '| 2026-12-14 | 2222222 | main | 1 | 1 | 0 | 0 | 0 | 0 | 1.0 | 0.23.1 |';
    report(root, ...HEAD, a, '', 'Ф1: заметка.', b, 'Ф2: заметка.');
    await command.run(['--report', 'work/m.md']);
    expect(read(root)).toEqual([
      ...HEAD,
      a,
      '',
      'Ф1: заметка.',
      b,
      ROW,
      'Ф2: заметка.',
    ]);
  });

  test('--report: последняя строка с `\\|` в ячейке — строка узнаётся по дате', async () => {
    const { root, command } = setup({ test: () => 'зелёные' });
    const piped =
      '| 2026-12-14 | 2222222 | main | 2 | 1 | 1 | 0 | 0 | 1: `a \\|\\| b` | 1.0 | 0.23.1 |';
    report(root, ...HEAD, piped, '', 'заметка');
    await command.run(['--report', 'work/m.md']);
    expect(read(root)).toEqual([...HEAD, piped, ROW, '', 'заметка']);
  });

  test('--report: шапка без строк — строка сразу после разделителя', async () => {
    const { root, command } = setup({ test: () => 'зелёные' });
    report(root, ...HEAD, '', 'Отчёт пуст.');
    await command.run(['--report', 'work/m.md']);
    expect(read(root)).toEqual([...HEAD, ROW, '', 'Отчёт пуст.']);
  });

  test('--report: файл без шапки и строк — шапка и строка в конец, в выводе предупреждение', async () => {
    const { root, command } = setup({ test: () => 'зелёные' });
    report(root, '# Чужой файл', '', 'текст');
    const out = (await command.run(['--report', 'work/m.md'])).out;
    expect(read(root)).toEqual([
      '# Чужой файл',
      '',
      'текст',
      '',
      ...HEAD.slice(2),
      ROW,
    ]);
    expect(out).toContain('Шапки отчёта не было — добавлена в конец.');
  });

  test('--report: чужая таблица выше шапки отчёта — строка после разделителя отчёта', async () => {
    const { root, command } = setup({ test: () => 'зелёные' });
    const other = ['| a | b |', '|---|---|', '| 1 | 2 |', ''];
    report(root, ...other, ...HEAD, '', 'Отчёт пуст.');
    await command.run(['--report', 'work/m.md']);
    expect(read(root)).toEqual([...other, ...HEAD, ROW, '', 'Отчёт пуст.']);
  });

  test('--report: новый файл — без предупреждения о шапке', async () => {
    const { command } = setup({ test: () => 'зелёные' });
    const out = (await command.run(['--report', 'work/new.md'])).out;
    expect(out).not.toContain('Шапки отчёта не было — добавлена в конец.');
  });

  /** Ячейка «Пробелы» строки отчёта */
  const gaps = (root: string) =>
    (
      read(root)
        .filter((l) => l.startsWith('| 2026-12-15'))
        .at(-1) ?? ''
    )
      .split('|')[9]
      ?.trim();

  test('«Пробелы»: файл без связанных тестов с мутантом — назван', async () => {
    const { root, command } = setup({
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? args[1] === '--show-toplevel'
              ? root
              : 'abc1234'
            : args.includes('--cached') || args.includes('--name-only')
              ? 'x.ts\n'
              : '@@ -2 +2 @@\n+  return a >= 0;\n',
        ),
    });
    await command.run(['--report', 'work/m.md']);
    expect(gaps(root)).toBe('пропущено: x.ts — нет тестов');
  });

  test('файл без тестов и без мутантов — не назван ни строкой, ни в «Пробелах»', async () => {
    const { root, command } = setup({
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? args[1] === '--show-toplevel'
              ? root
              : 'abc1234'
            : args.includes('--cached') || args.includes('--name-only')
              ? 'x.ts\n'
              : '@@ -3 +3 @@\n+}\n',
        ),
    });
    const { out } = await command.run(['--report', 'work/m.md']);
    expect(out?.join('\n')).not.toContain('x.ts');
    expect(gaps(root)).toBe('');
  });

  test('названный файл, которого нет, — строкой о тестах, без падения', async () => {
    const { command } = setup();
    expect((await command.run(['gone.ts'])).out).toContain(
      '- gone.ts — нет связанных тестов (`--tests`)',
    );
  });

  test('названный каталог — строкой о тестах, остальные файлы идут', async () => {
    const { root, seen, command } = setup();
    mkdirSync(join(root, 'dir'));
    const { out } = await command.run(['dir', 'x.ts']);
    expect(out).toContain('- dir — нет связанных тестов (`--tests`)');
    expect(seen).toContain('x.test.ts:return a > 0;');
  });

  test('«Пробелы»: «|» в имени файла — экранирован', async () => {
    const { root, command } = setup({
      test: () => 'красные',
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? args[1] === '--show-toplevel'
              ? root
              : 'abc1234'
            : args.includes('--cached')
              ? 'a|b.ts\n'
              : args.includes('--name-only')
                ? 'a|b.ts\n'
                : '@@ -2 +2 @@\n+  return a >= 0;\n',
        ),
    });
    writeFileSync(join(root, 'a|b.ts'), SOURCE);
    await command.run(['--report', 'work/m.md']);
    const row = read(root).find((l) => l.startsWith('| 2026-12-15')) ?? '';
    expect(row).toContain('| пропущено: a\\|b.ts — нет тестов |');
  });

  test('«Пробелы»: тесты красные до мутаций — назван с причиной', async () => {
    const { root, command } = setup({ test: () => 'красные' });
    await command.run(['--report', 'work/m.md']);
    expect(gaps(root)).toBe('пропущено: x.ts — тесты красные до мутаций');
  });

  test('«Пробелы»: пропущенный файл без мутантов в изменённых строках — ячейка пуста', async () => {
    const { root, command } = setup({
      test: () => 'красные',
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? args[1] === '--show-toplevel'
              ? root
              : 'abc1234'
            : args.includes('--cached') || args.includes('--name-only')
              ? 'x.ts\nx.test.ts\n'
              : '@@ -3 +3 @@\n+}\n',
        ),
    });
    const out = (await command.run(['--report', 'work/m.md'])).out;
    expect(gaps(root)).toBe('');
    // Мутировать нечего — тесты не идут, и о красных сказать нечего.
    expect(out?.join('\n')).not.toContain('x.ts');
  });

  test('«Пробелы»: два пропущенных — через «; », в порядке файлов', async () => {
    const { root, command } = setup({
      test: () => 'красные',
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? args[1] === '--show-toplevel'
              ? root
              : 'abc1234'
            : args.includes('--cached')
              ? 'x.ts\nx.test.ts\ny.ts\n'
              : args.includes('--name-only')
                ? 'x.ts\ny.ts\n'
                : '@@ -2 +2 @@\n+  return a >= 0;\n',
        ),
    });
    writeFileSync(join(root, 'y.ts'), SOURCE);
    await command.run(['--report', 'work/m.md']);
    expect(gaps(root)).toBe(
      'пропущено: x.ts — тесты красные до мутаций; пропущено: y.ts — нет тестов',
    );
  });

  test('«Пробелы»: тесты только по графу, красные, по имени тестов нет — назван', async () => {
    const { root, command } = setup({
      links: (file) => imported(file.endsWith('z.test.ts'), join(root, 'x.ts')),
      test: () => 'красные',
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? args[1] === '--show-toplevel'
              ? root
              : 'abc1234'
            : args.includes('--cached')
              ? 'x.ts\nz.test.ts\n'
              : args.includes('--name-only')
                ? 'x.ts\n'
                : '@@ -2 +2 @@\n+  return a >= 0;\n',
        ),
    });
    writeFileSync(join(root, 'z.test.ts'), "import './x';\n");
    const out = (await command.run(['--report', 'work/m.md'])).out;
    expect(out?.join('\n')).toContain('по имени тестов нет: файл пропущен');
    expect(gaps(root)).toBe('пропущено: x.ts — тесты красные до мутаций');
  });

  test('--report: пустой файл отчёта — полная шапка, без предупреждения', async () => {
    const { root, command } = setup({ test: () => 'зелёные' });
    report(root, '');
    const out = (await command.run(['--report', 'work/m.md'])).out;
    expect(readFileSync(join(root, 'work/m.md'), 'utf8')).toStartWith(
      '# Мутации\n',
    );
    expect(out).not.toContain('Шапки отчёта не было — добавлена в конец.');
  });

  test('«Пробелы»: тесты по графу красные, по имени зелёные — не пропуск', async () => {
    const { root, command } = setup({
      links: (file) => imported(file.endsWith('z.test.ts'), join(root, 'x.ts')),
      test: (_dir, files) =>
        files.some((f) => f.endsWith('z.test.ts')) ? 'красные' : 'зелёные',
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? args[1] === '--show-toplevel'
              ? root
              : 'abc1234'
            : args.includes('--cached')
              ? 'x.ts\nx.test.ts\nz.test.ts\n'
              : args.includes('--name-only')
                ? 'x.ts\n'
                : '@@ -2 +2 @@\n+  return a >= 0;\n',
        ),
    });
    writeFileSync(join(root, 'z.test.ts'), "import './x';\n");
    const out = (await command.run(['--report', 'work/m.md'])).out;
    expect(out?.join('\n')).toContain('только по имени');
    expect(gaps(root)).toBe('');
  });

  /** `x.ts` из строк; дифф — названные строки, тесты — `x.test.ts` */
  const project = (
    lines: string[],
    changed: number[],
    over: Partial<MutateRunner> = {},
  ) => {
    const stand = setup({
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? args[1] === '--show-toplevel'
              ? stand.root
              : 'abc1234'
            : args.includes('--cached') || args.includes('--name-only')
              ? 'x.ts\nx.test.ts\n'
              : changed.map((n) => `@@ -${n} +${n} @@`).join('\n'),
        ),
      ...over,
    });
    writeFileSync(join(stand.root, 'x.ts'), lines.join('\n'));
    return stand;
  };
  const summary = (out: readonly string[] | undefined) =>
    out?.find((l) => l.startsWith('Мутантов'));
  /** Снятая обёртка даёт `-a ** b` — синтаксическую ошибку; мутант один */
  const DANGLING = [
    'export function f(a: number, b: number) {',
    '  return -g(a ** b);',
    '}',
    '',
  ];

  test('неразбираемый мутант — «не разобран»: тесты не идут, не убит, файл цел', async () => {
    let runs = 0;
    const { root, command } = project(DANGLING, [2], {
      test: () => {
        runs += 1;
        return 'зелёные';
      },
    });
    const done = await command.run(['--strict']);
    expect(runs).toBe(1);
    expect(done.ok).toBe(true);
    expect(summary(done.out)).toBe(
      'Мутантов — 1: убито 0, выжило 0, отсеяно типами 0, не разобрано 1; 0.0 с.',
    );
    expect(readFileSync(join(root, 'x.ts'), 'utf8')).toBe(DANGLING.join('\n'));
  });

  test('исходник сам не разбирается — проверка выключена, мутанты гоняются', async () => {
    let runs = 0;
    const { command } = project(
      ['export function f(a: number) {', '  return a >= 0;', '}', 'break;'],
      [2],
      {
        test: () => {
          runs += 1;
          return runs === 1 ? 'зелёные' : 'красные';
        },
      },
    );
    expect(summary((await command.run([])).out)).toBe(
      'Мутантов — 1: убито 1, выжило 0, отсеяно типами 0; 0.0 с.',
    );
    expect(runs).toBe(2);
  });

  const TWO = [
    'export function f(a: number, b: number) {',
    '  const x = a >= 0;',
    '  return a <= b;',
    '}',
    '',
  ];

  test('таймаут — не убит и не выжил: tsc не идёт, строка с местом, следующий мутант гоняется', async () => {
    let runs = 0;
    let checks = 0;
    const { command } = project(TWO, [2, 3], {
      test: () =>
        (['зелёные', 'таймаут', 'красные'] as const)[runs++] ?? 'красные',
      typecheck: () => {
        checks += 1;
        return true;
      },
    });
    const done = await command.run(['--strict', '--report', 'work/m.md']);
    expect(runs).toBe(3);
    expect(checks).toBe(0);
    expect(done.ok).toBe(true);
    expect(summary(done.out)).toBe(
      'Мутантов — 2: убито 1, выжило 0, отсеяно типами 0, таймаут 1; 0.0 с.',
    );
    expect(done.out).toContain(
      '- x.ts:2 — >= → >: снят таймаутом — не убит и не выжил',
    );
    expect(done.out?.join('\n')).not.toContain('| Место');
  });

  test('--strict с таймаутом и выжившим — не ok; строка таймаута — до таблицы выживших', async () => {
    let runs = 0;
    const { command } = project(TWO, [2, 3], {
      test: () => (runs++ === 1 ? 'таймаут' : 'зелёные'),
    });
    const done = await command.run(['--strict']);
    expect(done.ok).toBe(false);
    const out = done.out ?? [];
    const timeout = out.findIndex((l) => l.includes('снят таймаутом'));
    expect(timeout).toBeGreaterThan(-1);
    expect(timeout).toBeLessThan(out.findIndex((l) => l.startsWith('| Место')));
  });

  test('«Пробелы»: пропуск, таймауты, не разобрано — по порядку; `|` экранирован', async () => {
    let runs = 0;
    const stand = setup({
      test: () => (runs++ === 0 ? 'зелёные' : 'таймаут'),
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? args[1] === '--show-toplevel'
              ? stand.root
              : 'abc1234'
            : args.includes('--cached')
              ? 'a|b.ts\na|b.test.ts\ny.ts\n'
              : args.includes('--name-only')
                ? 'a|b.ts\ny.ts\n'
                : '@@ -2 +2 @@\n@@ -4 +4 @@\n',
        ),
    });
    writeFileSync(
      join(stand.root, 'a|b.ts'),
      [
        'export function f(a: number, b: number) {',
        '  const x = a >= 0;',
        '  const y = 1;',
        '  return -g(a ** b);',
        '}',
      ].join('\n'),
    );
    writeFileSync(join(stand.root, 'y.ts'), SOURCE);
    await stand.command.run(['--report', 'work/m.md']);
    const row = read(stand.root).find((l) => l.startsWith('| 2026-12-15'));
    expect(row).toContain(
      '| 2 | 0 | 0 | 0 |  | пропущено: y.ts — нет тестов; таймаут: a\\|b.ts:2; не разобрано: 1 |',
    );
  });

  test('«Пробелы»: два таймаута — через «, »; только неразобранные — числом', async () => {
    let runs = 0;
    const { root, command } = project(TWO, [2, 3], {
      test: () => (runs++ === 0 ? 'зелёные' : 'таймаут'),
    });
    await command.run(['--report', 'work/m.md']);
    expect(gaps(root)).toBe('таймаут: x.ts:2, x.ts:3');
    const other = project(DANGLING, [2]);
    await other.command.run(['--report', 'work/m.md']);
    expect(gaps(other.root)).toBe('не разобрано: 1');
  });

  test('таймаут до мутаций — файл пропущен как с красными тестами', async () => {
    const { command } = setup({ test: () => 'таймаут' });
    const done = await command.run([]);
    expect(done.out).toContain(
      '- x.ts — тесты красные до мутаций: файл пропущен; прогон снят по пределу 300 с',
    );
    expect(summary(done.out)).toBe(
      'Мутантов — 0: убито 0, выжило 0, отсеяно типами 0; 0.0 с.',
    );
  });

  test('таймаут до мутаций только у тестов по графу — файл идёт с тестами по имени', async () => {
    const { root, command } = setup({
      links: (file) => imported(file.endsWith('z.test.ts'), join(root, 'x.ts')),
      test: (_dir, files) =>
        files.some((f) => f.endsWith('z.test.ts')) ? 'таймаут' : 'зелёные',
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? args[1] === '--show-toplevel'
              ? root
              : 'abc1234'
            : args.includes('--cached')
              ? 'x.ts\nx.test.ts\nz.test.ts\n'
              : args.includes('--name-only')
                ? 'x.ts\n'
                : '@@ -2 +2 @@\n',
        ),
    });
    writeFileSync(join(root, 'z.test.ts'), "import './x';\n");
    const out = (await command.run([])).out;
    expect(out?.join('\n')).toContain('только по имени');
    expect(summary(out)).toContain('Мутантов — 1');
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

  /** Мутант — после прогона без мутаций, который длился `seconds` */
  async function limitsAfter(seconds: number, peak: number | undefined) {
    let now = 0;
    const limits: RunLimits[] = [];
    const { command } = setup(
      {
        baseline: () => {
          now += seconds * 1000;
          return { run: 'зелёные', peak };
        },
        test: (_dir, _files, given) => {
          limits.push(given);
          return 'красные';
        },
      },
      () => now,
    );
    const { out } = await command.run([]);
    return { limits, out: out ?? [] };
  }

  test.each([
    [0, 60],
    [11, 63],
    [40, 150],
    [100, 300],
  ])(
    'прогон без мутаций %d с — предел мутанта %d с',
    async (seconds, limit) => {
      const { limits } = await limitsAfter(seconds, 0);
      expect(limits.map(({ ms }) => ms)).toEqual([limit * 1000]);
    },
  );

  test('предел памяти — 1 ГБ или три пика прогона без мутаций', async () => {
    expect((await limitsAfter(1, 0)).limits[0]?.bytes).toBe(1024 * MB);
    expect((await limitsAfter(1, 400 * MB)).limits[0]?.bytes).toBe(1200 * MB);
  });

  test('пика нет (нет `ps`) — памяти нет предела, строка одна на прогон', async () => {
    const limits: RunLimits[] = [];
    const { root, command } = setup({
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? root
            : args.includes('--cached')
              ? 'x.ts\nx.test.ts\ny.ts\ny.test.ts\n'
              : '@@ -2 +2 @@\n',
        ),
      baseline: () => ({ run: 'зелёные' }),
      test: (_dir, _files, given) => {
        limits.push(given);
        return 'красные';
      },
    });
    writeFileSync(join(root, 'y.ts'), SOURCE);
    const { out } = await command.run([join(root, 'x.ts'), join(root, 'y.ts')]);
    expect(limits.map(({ bytes }) => bytes)).toEqual([
      Number.POSITIVE_INFINITY,
      Number.POSITIVE_INFINITY,
    ]);
    expect(out?.filter((l) => l.includes('`ps`'))).toEqual([
      'Предел памяти не держится: нет `ps`.',
    ]);
    expect((await limitsAfter(1, 0)).out.join('\n')).not.toContain('`ps`');
  });

  /** Изменён один `x.ts`, тесты — по имени и по графу (`y.test.ts`) */
  function twoSets(
    baseline: MutateRunner['baseline'],
    tests = 'x.ts\nx.test.ts\ny.test.ts\n',
  ) {
    const stand = setup({
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? args[1] === '--show-toplevel'
              ? stand.root
              : 'abc1234'
            : args.includes('--cached')
              ? tests
              : args.includes('--name-only')
                ? 'x.ts\n'
                : '@@ -2 +2 @@\n',
        ),
      links: (file) =>
        imported(file.endsWith('y.test.ts'), join(stand.root, 'x.ts')),
      baseline,
    });
    writeFileSync(join(stand.root, 'y.test.ts'), '');
    return stand;
  }

  test('красные до мутаций — назван первый красный тест прогона, из-за которого файл пропущен', async () => {
    const red = (files: readonly string[]) => ({
      run: 'красные' as const,
      red: `${files.at(-1)}, «т»`,
    });
    const both = twoSets((_dir, files) => red(files));
    expect((await both.command.run([])).out).toContain(
      '- x.ts — тесты красные до мутаций: файл пропущен; первый красный — x.test.ts, «т»',
    );
    const graphOnly = twoSets((_dir, files) => red(files), 'x.ts\ny.test.ts\n');
    expect((await graphOnly.command.run([])).out).toContain(
      '- x.ts — тесты по графу красные до мутаций, по имени тестов нет: файл пропущен; первый красный — y.test.ts, «т»',
    );
    const narrowed = twoSets((_dir, files) =>
      files.includes('y.test.ts') ? red(files) : { run: 'зелёные', peak: 0 },
    );
    expect((await narrowed.command.run([])).out).toContain(
      '- x.ts — тесты по графу красные до мутаций: только по имени и `--tests`; первый красный — y.test.ts, «т»',
    );
  });

  test('прогон без мутаций снят по пределу — так и сказано; имени нет — без хвоста', async () => {
    const slow = twoSets(() => ({ run: 'таймаут' }), 'x.ts\nx.test.ts\n');
    expect((await slow.command.run([])).out).toContain(
      '- x.ts — тесты красные до мутаций: файл пропущен; прогон снят по пределу 300 с',
    );
    const mute = twoSets(() => ({ run: 'красные' }), 'x.ts\nx.test.ts\n');
    expect((await mute.command.run([])).out).toContain(
      '- x.ts — тесты красные до мутаций: файл пропущен',
    );
  });

  test('файл без мутантов — тесты не гоняются', async () => {
    let runs = 0;
    const { root, command } = setup({
      baseline: () => {
        runs += 1;
        return { run: 'красные' };
      },
    });
    writeFileSync(join(root, 'x.ts'), "export * from './y';\n\n");
    const { out } = await command.run([]);
    expect(runs).toBe(0);
    expect(out?.join('\n')).not.toContain('x.ts');
  });

  test('снят по памяти — не убит и не выжил: tsc не идёт, строка, «Пробелы»', async () => {
    let checks = 0;
    let runs = 0;
    const lines = [
      'export function f(a: number, b: number) {',
      '  const x = a >= 0;',
      '  const y = a <= b;',
      '  return b >= a;',
      '}',
    ];
    const { root, command } = project(lines, [2, 3, 4], {
      test: () =>
        (['зелёные', 'память', 'таймаут'] as const)[runs++] ?? 'красные',
      typecheck: () => {
        checks += 1;
        return true;
      },
    });
    const done = await command.run(['--strict', '--report', 'work/m.md']);
    expect(checks).toBe(0);
    expect(done.ok).toBe(true);
    expect(done.out).toContain(
      'Мутантов — 3: убито 1, выжило 0, отсеяно типами 0, таймаут 1, снято по памяти 1; 0.0 с.',
    );
    expect(done.out).toContain(
      '- x.ts:2 — >= → >: снят по памяти — не убит и не выжил',
    );
    const row = readFileSync(join(root, 'work/m.md'), 'utf8');
    expect(row).toContain('| таймаут: x.ts:3; память: x.ts:2 |');
  });

  /**
   * `x.ts` с двумя выживающими мутантами; `far.test.ts` — в трёх шагах, по
   * имени — `x.test.ts`, если не убран из списка файлов
   */
  function rounds(
    over: Partial<MutateRunner> = {},
    listed = 'x.ts\nx.test.ts\nfar.test.ts\n',
    now?: () => number,
  ) {
    const seen: string[] = [];
    const chain: Record<string, string> = {
      'far.test.ts': 'a.ts',
      'a.ts': 'b.ts',
      'b.ts': 'x.ts',
    };
    const stand = setup(
      {
        git: (args) =>
          ok(
            args[0] === 'rev-parse'
              ? args[1] === '--show-toplevel'
                ? stand.root
                : 'abc1234'
              : args.includes('--cached')
                ? listed
                : args.includes('--name-only')
                  ? 'x.ts\n'
                  : '@@ -2 +2 @@\n@@ -3 +3 @@\n',
          ),
        links: (file) => {
          const to = chain[basename(file)];
          return imported(to !== undefined, join(stand.root, to ?? ''));
        },
        test: (_dir, files) => {
          seen.push(files.join(','));
          return 'зелёные';
        },
        ...over,
      },
      now,
    );
    writeFileSync(
      join(stand.root, 'x.ts'),
      [
        'export function f(a: number, b: number) {',
        '  const x = a >= 0;',
        '  return a <= b;',
        '}',
      ].join('\n'),
    );
    return { ...stand, seen };
  }
  /** Дальний тест: красный на мутанте строки `line`, до мутаций — зелёный */
  const kills = (root: () => string, seen: string[], mark: string) =>
    ((_dir, files) => {
      seen.push(files.join(','));
      const text = readFileSync(join(root(), 'x.ts'), 'utf8');
      return files.includes('far.test.ts') && text.includes(mark)
        ? 'красные'
        : 'зелёные';
    }) satisfies MutateRunner['test'];

  test('выжившего первого круга проверяют дальние: упал — убит; прогон без мутаций — один', async () => {
    const seen: string[] = [];
    const stand = rounds({
      test: kills(() => stand.root, seen, 'a > 0'),
    });
    const done = await stand.command.run([]);
    expect(seen).toEqual([
      'x.test.ts',
      'x.test.ts',
      'far.test.ts',
      'far.test.ts',
      'x.test.ts',
      'far.test.ts',
    ]);
    expect(summary(done.out)).toBe(
      'Мутантов — 2: убито 1, выжило 1, отсеяно типами 0; 0.0 с.',
    );
  });

  test('прогон дальних без мутаций идёт на исходном тексте', async () => {
    const texts: string[] = [];
    const stand = rounds({
      baseline: (_dir, files) => {
        texts.push(
          `${files}:${readFileSync(join(stand.root, 'x.ts'), 'utf8').includes('a >= 0')}`,
        );
        return { run: 'зелёные', peak: 0 };
      },
    });
    await stand.command.run([]);
    expect(texts).toEqual(['x.test.ts:true', 'far.test.ts:true']);
  });

  test('пределы второго круга — от своего прогона без мутаций', async () => {
    let now = 0;
    const limits: string[] = [];
    const stand = rounds(
      {
        baseline: (_dir, files) => {
          now += (files.includes('far.test.ts') ? 40 : 11) * 1000;
          return { run: 'зелёные', peak: 0 };
        },
        test: (_dir, files, { ms }) => {
          limits.push(`${files}:${ms / 1000}`);
          return 'зелёные';
        },
      },
      undefined,
      () => now,
    );
    await stand.command.run([]);
    expect(limits.slice(0, 2)).toEqual(['x.test.ts:63', 'far.test.ts:150']);
  });

  test('файл без первого круга идёт с дальними — и второго круга у него нет', async () => {
    const stand = rounds({}, 'x.ts\nfar.test.ts\n');
    const done = await stand.command.run([]);
    expect(stand.seen).toEqual(['far.test.ts', 'far.test.ts', 'far.test.ts']);
    expect(done.out?.join('\n')).not.toContain('нет связанных тестов');
    expect(summary(done.out)).toContain('выжило 2');
  });

  test('дальние красные до мутаций — выживший остаётся, строкой об этом; повторно не меряются', async () => {
    let bases = 0;
    const stand = rounds({
      baseline: (_dir, files) => {
        bases += 1;
        return files.includes('far.test.ts')
          ? { run: 'красные', red: 'far.test.ts, «т»' }
          : { run: 'зелёные', peak: 0 };
      },
    });
    const done = await stand.command.run([]);
    expect(bases).toBe(2);
    expect(stand.seen).toEqual(['x.test.ts', 'x.test.ts']);
    expect(done.out).toContain(
      '- x.ts — дальние тесты красные до мутаций: выжившие проверены без них; первый красный — far.test.ts, «т»',
    );
    expect(summary(done.out)).toContain('выжило 2');
  });

  test('отсеянный типами и убитый первым кругом до дальних не доходят; выживших нет — дальние не зваются', async () => {
    let checks = 0;
    const typed = rounds({ typecheck: () => checks++ === 0 });
    await typed.command.run([]);
    expect(typed.seen).toEqual(['x.test.ts', 'x.test.ts', 'x.test.ts']);
    const seen: string[] = [];
    const dead = rounds({
      baseline: () => ({ run: 'зелёные', peak: 0 }),
      test: (_dir, files) => {
        seen.push(files.join(','));
        return 'красные';
      },
    });
    await dead.command.run([]);
    expect(seen).toEqual(['x.test.ts', 'x.test.ts']);
  });

  test('дальние сняты по пределу — «таймаут», а не убит и не выжил', async () => {
    const stand = rounds({
      baseline: () => ({ run: 'зелёные', peak: 0 }),
      test: (_dir, files) =>
        files.includes('far.test.ts') ? 'таймаут' : 'зелёные',
    });
    expect(summary((await stand.command.run([])).out)).toContain(
      'убито 0, выжило 0, отсеяно типами 0, таймаут 2',
    );
  });

  test('тест, названный `--tests`, во втором круге не повторяется', async () => {
    const stand = rounds();
    await stand.command.run(['--tests', 'far.test.ts']);
    expect(new Set(stand.seen)).toEqual(new Set(['x.test.ts,far.test.ts']));
  });

  test('запуск из подкаталога: дальние тесты — от него', async () => {
    const root = temp('dmg-mutate-test-');
    mkdirSync(join(root, 'pkg'));
    writeFileSync(join(root, 'pkg/x.ts'), SOURCE);
    const chain: Record<string, string> = {
      'far.test.ts': 'a.ts',
      'a.ts': 'b.ts',
      'b.ts': 'x.ts',
    };
    const runs: string[] = [];
    const command = new MutateCommand(join(root, 'pkg'), '0.23.1', {
      git: (args) =>
        ok(
          args[0] === 'rev-parse'
            ? root
            : args.includes('--cached')
              ? 'pkg/x.ts\npkg/far.test.ts\n'
              : args.includes('--name-only')
                ? 'pkg/x.ts\n'
                : '@@ -2 +2 @@\n',
        ),
      prepare: () => root,
      cleanup: () => {},
      baseline: (_dir, files) => {
        runs.push(files.join(','));
        return { run: 'зелёные', peak: 0 };
      },
      test: () => 'красные',
      typecheck: () => true,
      links: (file) => {
        const to = chain[basename(file)];
        return imported(to !== undefined, join(root, 'pkg', to ?? ''));
      },
    });
    await command.run([]);
    expect(runs).toEqual(['far.test.ts']);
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
        return 'зелёные';
      },
    });
    await expect(command.run([])).rejects.toThrow('сбой запуска');
    expect(readFileSync(join(root, 'x.ts'), 'utf8')).toBe(SOURCE);
    expect(cleaned).toEqual([root]);
  });
});

describe('ProcessRunner', () => {
  const dir = () => temp('dmg-mutate-run-');
  /** Пределы, до которых прогон теста не доходит */
  const wide = { ms: 60_000, bytes: Number.POSITIVE_INFINITY };
  const MB = 1024 * 1024;

  /** Процесс снят: сигнал 0 до него не доходит */
  async function gone(pid: number) {
    for (let i = 0; i < 100; i++) {
      try {
        process.kill(pid, 0);
      } catch {
        return true;
      }
      await Bun.sleep(20);
    }
    process.kill(pid, 'SIGKILL');
    return false;
  }

  /** Тест, запустивший `sleep`: pid внука — в файле `pid`, дальше `tail` */
  const spawner = (tail: string) =>
    [
      "import { writeFileSync } from 'node:fs';",
      "import { test } from 'bun:test';",
      "test('внук', () => {",
      "  const child = Bun.spawn(['sleep', '30']);",
      '  child.unref();',
      "  writeFileSync('pid', String(child.pid));",
      `  ${tail}`,
      '});',
      '',
    ].join('\n');
  const grandchild = (root: string) =>
    Number(readFileSync(join(root, 'pid'), 'utf8'));

  test('копия репо: всё дерево без `.git`, ссылки ссылкой, пакеты — на оригинал, workspace — на копию; снимается', () => {
    const root = dir();
    const at = (p: string, text = '') => {
      mkdirSync(dirname(join(root, p)), { recursive: true });
      writeFileSync(join(root, p), text);
    };
    at('a/x.ts', 'x');
    at('.git/HEAD');
    at('.dmg/graph.json', '{}');
    at('node_modules/ext/i.ts', 'p');
    at('pkgs/dom/age.ts', 'age');
    mkdirSync(join(root, 'node_modules/@x'), { recursive: true });
    symlinkSync('../../pkgs/dom', join(root, 'node_modules/@x/dom'));
    symlinkSync(join(root, 'pkgs/dom'), join(root, 'node_modules/@x/abs'));
    symlinkSync('a', join(root, 'link'));
    const outside = dir();
    symlinkSync(outside, join(root, 'node_modules/@x/ext'));
    const runner = new ProcessRunner(root, dir());
    const copy = runner.prepare(root);
    // Имя с pid: по нему следующий прогон узнаёт брошенную копию.
    expect(basename(copy)).toStartWith(`dmg-mutate-${process.pid}-`);
    expect(readlinkSync(join(copy, 'node_modules/@x/ext'))).toBe(outside);
    expect(readFileSync(join(copy, 'a/x.ts'), 'utf8')).toBe('x');
    expect(readFileSync(join(copy, '.dmg/graph.json'), 'utf8')).toBe('{}');
    expect(existsSync(join(copy, '.git'))).toBe(false);
    expect(readlinkSync(join(copy, 'link'))).toBe('a');
    expect(readlinkSync(join(copy, 'node_modules/ext'))).toBe(
      join(root, 'node_modules/ext'),
    );
    expect(realpathSync(join(copy, 'node_modules/@x/dom'))).toBe(
      realpathSync(join(copy, 'pkgs/dom')),
    );
    expect(readlinkSync(join(copy, 'node_modules/@x/abs'))).toBe(
      join(copy, 'pkgs/dom'),
    );
    writeFileSync(join(copy, 'a/x.ts'), 'мутант');
    expect(readFileSync(join(root, 'a/x.ts'), 'utf8')).toBe('x');
    runner.cleanup(copy);
    expect(existsSync(copy)).toBe(false);
    expect(existsSync(join(root, 'node_modules/ext/i.ts'))).toBe(true);
  });

  test('копия прогона с мёртвым процессом снимается следующим прогоном, с живым — нет', () => {
    const root = dir();
    // Свой каталог копий: тест на мутанте `sweep` не снимет копию прогона.
    const base = dir();
    const dead = mkdtempSync(join(base, 'dmg-mutate-999999999-'));
    const alive = mkdtempSync(join(base, `dmg-mutate-${process.pid}-`));
    // pid 1 жив, но чужой (EPERM) — его копия не снимается.
    const foreign = mkdtempSync(join(base, 'dmg-mutate-1-'));
    const runner = new ProcessRunner(root, base);
    runner.cleanup(runner.prepare(root));
    expect(existsSync(dead)).toBe(false);
    expect(existsSync(alive)).toBe(true);
    expect(existsSync(foreign)).toBe(true);
    runner.cleanup(alive);
  });

  test('копия не собралась — снята, ошибка наружу', () => {
    const root = dir();
    const base = dir();
    mkdirSync(join(root, 'closed'));
    chmodSync(join(root, 'closed'), 0o000);
    const runner = new ProcessRunner(root, base);
    try {
      expect(() => runner.prepare(root)).toThrow();
      expect(readdirSync(base)).toEqual([]);
    } finally {
      chmodSync(join(root, 'closed'), 0o755);
    }
  });

  test('`tsc` ищется вверх до корня копии: проект в подкаталоге монорепо', async () => {
    const root = dir();
    mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
    mkdirSync(join(root, 'pkg'));
    const tsc = join(root, 'node_modules/.bin/tsc');
    writeFileSync(tsc, '#!/bin/sh\n[ "$1" = --noEmit ]\n');
    chmodSync(tsc, 0o755);
    const runner = new ProcessRunner(root, dir());
    const copy = runner.prepare(root);
    expect(await runner.typecheck(join(copy, 'pkg'))).toBe(true);
    runner.cleanup(copy);
  });

  test('tsc проекта: нет — undefined; есть — код выхода `tsc --noEmit`', async () => {
    const root = dir();
    const runner = new ProcessRunner(root, dir());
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
    const runner = new ProcessRunner(root, dir());
    expect(await runner.test(root, ['ok.test.ts'], wide)).toBe('зелёные');
    expect(await runner.test(root, ['bad.test.ts'], wide)).toBe('красные');
    // --bail: после упавшего файла следующий не идёт.
    writeFileSync(
      join(root, 'mark.test.ts'),
      "import { test } from 'bun:test';\nimport { writeFileSync } from 'node:fs';\ntest('m', () => writeFileSync('mark', ''));\n",
    );
    expect(await runner.test(root, ['bad.test.ts', 'mark.test.ts'], wide)).toBe(
      'красные',
    );
    expect(existsSync(join(root, 'mark'))).toBe(false);
    expect(runner.git(['--version'])).toMatchObject({ code: 0 });
    expect(runner.git(['--version']).out).toStartWith('git version');
    expect(runner.git(['no-such-command']).code).not.toBe(0);
  }, 30_000);

  test('тест дольше 5 с — не упавший: мутант, от которого тест лишь медленнее, не «убит»', async () => {
    const root = dir();
    writeFileSync(
      join(root, 'slow.test.ts'),
      "import { test } from 'bun:test';\ntest('t', () => Bun.sleep(6_000));\n",
    );
    const runner = new ProcessRunner(root, dir());
    expect(await runner.test(root, ['slow.test.ts'], wide)).toBe('зелёные');
  }, 30_000);

  test('предел прогона: синхронный цикл — «таймаут», и со своим обработчиком SIGTERM; упавший и убивший себя — «красные»', async () => {
    const root = dir();
    const file = (name: string, body: string) =>
      writeFileSync(
        join(root, name),
        `import { expect, test } from 'bun:test';\ntest('t', () => {\n${body}\n});\n`,
      );
    file('loop.test.ts', 'for (;;) {}');
    file('deaf.test.ts', "process.on('SIGTERM', () => {});\nfor (;;) {}");
    file('red.test.ts', 'expect(1).toBe(2);');
    file('self.test.ts', "process.kill(process.pid, 'SIGTERM');\nfor (;;) {}");
    const runner = new ProcessRunner(root, dir());
    const short = { ...wide, ms: 1_000 };
    expect(await runner.test(root, ['loop.test.ts'], short)).toBe('таймаут');
    expect(await runner.test(root, ['deaf.test.ts'], short)).toBe('таймаут');
    const long = { ...wide, ms: 20_000 };
    expect(await runner.test(root, ['red.test.ts'], long)).toBe('красные');
    expect(await runner.test(root, ['self.test.ts'], long)).toBe('красные');
  }, 60_000);

  test('stop снимает и синхронный цикл со своим обработчиком SIGTERM', async () => {
    const root = dir();
    writeFileSync(
      join(root, 'deaf.test.ts'),
      "import { writeFileSync } from 'node:fs';\nimport { test } from 'bun:test';\ntest('t', () => {\nprocess.on('SIGTERM', () => {});\nwriteFileSync('started', '');\nfor (;;) {}\n});\n",
    );
    const runner = new ProcessRunner(root, dir());
    const run = runner.test(root, ['deaf.test.ts'], { ...wide, ms: 10_000 });
    while (!existsSync(join(root, 'started'))) await Bun.sleep(20);
    runner.stop();
    // Не снятый `stop` прогон дожил бы до предела — «таймаут».
    expect(await run).toBe('красные');
  }, 30_000);

  test('после обычного выхода таймер предела снят — процесс не ждёт его', () => {
    const root = dir();
    writeFileSync(
      join(root, 'ok.test.ts'),
      "import { test } from 'bun:test';\ntest('t', () => {});\n",
    );
    const script = `import { ProcessRunner } from ${JSON.stringify(join(import.meta.dir, 'mutate-command.ts'))};
const runner = new ProcessRunner(process.cwd(), process.cwd(), 60_000);
await runner.baseline(process.cwd(), ['ok.test.ts']);
await runner.test(process.cwd(), ['ok.test.ts'], { ms: 60_000, bytes: 2 ** 40 });`;
    writeFileSync(join(root, 'run.ts'), script);
    const proc = Bun.spawnSync(['bun', 'run.ts'], {
      cwd: root,
      stdin: 'ignore',
      timeout: 20_000,
    });
    expect(proc.exitCode).toBe(0);
  }, 30_000);

  test('снят по пределу — снят и процесс, который запустил тест', async () => {
    const root = dir();
    writeFileSync(join(root, 'hang.test.ts'), spawner('for (;;) {}'));
    const runner = new ProcessRunner(root, dir());
    expect(
      await runner.test(root, ['hang.test.ts'], { ...wide, ms: 3_000 }),
    ).toBe('таймаут');
    expect(await gone(grandchild(root))).toBe(true);
  }, 30_000);

  test('после зелёного прогона процесс теста тоже снят', async () => {
    const root = dir();
    writeFileSync(join(root, 'left.test.ts'), spawner(''));
    const runner = new ProcessRunner(root, dir());
    expect(await runner.test(root, ['left.test.ts'], wide)).toBe('зелёные');
    expect(await gone(grandchild(root))).toBe(true);
  }, 30_000);

  test('stop снимает и процесс, который запустил тест', async () => {
    const root = dir();
    writeFileSync(join(root, 'hang.test.ts'), spawner('for (;;) {}'));
    const runner = new ProcessRunner(root, dir());
    const run = runner.test(root, ['hang.test.ts'], { ...wide, ms: 10_000 });
    while (!existsSync(join(root, 'pid'))) await Bun.sleep(20);
    await Bun.sleep(50);
    runner.stop();
    expect(await run).toBe('красные');
    expect(await gone(grandchild(root))).toBe(true);
  }, 30_000);

  test('память группы выше предела — «память», а не «таймаут»', async () => {
    const root = dir();
    // Не больше 600 МБ: тест не занимает гигабайты и без предела.
    writeFileSync(
      join(root, 'hog.test.ts'),
      [
        "import { test } from 'bun:test';",
        "test('копит', () => {",
        '  const kept: Buffer[] = [];',
        '  while (kept.length < 60) kept.push(Buffer.alloc(10 * 1024 * 1024, 1));',
        '  for (;;) {}',
        '});',
        '',
      ].join('\n'),
    );
    const runner = new ProcessRunner(root, dir());
    expect(
      await runner.test(root, ['hog.test.ts'], {
        ms: 10_000,
        bytes: 200 * MB,
      }),
    ).toBe('память');
  }, 30_000);

  test('прогон без мутаций: пик памяти группы; красный — файл и имя теста', async () => {
    const root = dir();
    const head = "import { describe, expect, test } from 'bun:test';\n";
    const file = (name: string, body: string) =>
      writeFileSync(join(root, name), `${head}${body}\n`);
    file(
      'ok.test.ts',
      "test('ок', () => { console.error('чужой.test.ts:'); });",
    );
    file(
      'bad.test.ts',
      "describe('Замок', () => { test('снят', () => { expect(1).toBe(2); }); });",
    );
    file('load.test.ts', "import './нет';\ntest('т', () => {});");
    const temps = dir();
    const runner = new ProcessRunner(root, temps);
    const green = await runner.baseline(root, ['ok.test.ts']);
    expect(green.run).toBe('зелёные');
    expect(green.peak).toBeGreaterThanOrEqual(0);
    expect(green.red).toBeUndefined();
    expect(
      await runner.baseline(root, ['ok.test.ts', 'bad.test.ts']),
    ).toMatchObject({ run: 'красные', red: 'bad.test.ts, «Замок > снят»' });
    // Не загрузился — имени нет; хвост прежнего прогона не читается.
    expect(await runner.baseline(root, ['load.test.ts'])).toMatchObject({
      run: 'красные',
      red: 'load.test.ts',
    });
    expect(readdirSync(temps)).toEqual([]);
  }, 30_000);

  test('прогон без мутаций: пик не меньше занятого тестом', async () => {
    const root = dir();
    writeFileSync(
      join(root, 'big.test.ts'),
      "import { test } from 'bun:test';\ntest('t', async () => { const kept = Buffer.alloc(150 * 1024 * 1024, 1); await Bun.sleep(1_500); kept.at(0); });\n",
    );
    const runner = new ProcessRunner(root, dir());
    const done = await runner.baseline(root, ['big.test.ts']);
    expect(done.peak).toBeGreaterThan(150 * MB);
  }, 30_000);

  test('прогон без мутаций снят по пределу — «таймаут»', async () => {
    const root = dir();
    writeFileSync(
      join(root, 'loop.test.ts'),
      "import { test } from 'bun:test';\ntest('t', () => { for (;;) {} });\n",
    );
    const runner = new ProcessRunner(root, dir(), 1_000);
    expect((await runner.baseline(root, ['loop.test.ts'])).run).toBe('таймаут');
  }, 30_000);

  /** Прогон без мутаций и мутант в отдельном процессе — со своим окружением */
  function apart(root: string, env: Record<string, string>, body: string) {
    writeFileSync(
      join(root, 'run.ts'),
      `import { ProcessRunner } from ${JSON.stringify(join(import.meta.dir, 'mutate-command.ts'))};
const runner = new ProcessRunner(process.cwd(), process.cwd());
${body}`,
    );
    const proc = Bun.spawnSync([process.execPath, 'run.ts'], {
      cwd: root,
      stdin: 'ignore',
      env,
      timeout: 20_000,
    });
    return JSON.parse(proc.stdout.toString());
  }

  test('заголовок `GITHUB_ACTIONS` — имя то же; заголовка нет — имени нет, без ошибки', () => {
    const root = dir();
    writeFileSync(
      join(root, 'bad.test.ts'),
      "import { test } from 'bun:test';\ntest('t', () => { throw new Error('x'); });\n",
    );
    writeFileSync(join(root, 'exit.test.ts'), 'process.exit(1);\n');
    const red = (file: string) =>
      `const done = await runner.baseline(process.cwd(), ['${file}']);
console.log(JSON.stringify({ ...done, peak: undefined }));`;
    // Без режима агента `bun test` пишет заголовок группой GitHub.
    const path = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin` };
    expect(
      apart(root, { ...path, GITHUB_ACTIONS: 'true' }, red('bad.test.ts')),
    ).toEqual({ run: 'красные', red: 'bad.test.ts, «t»' });
    // В режиме агента упавший без `(fail)` файл не назван вовсе.
    expect(
      apart(root, { ...path, CLAUDECODE: '1' }, red('exit.test.ts')),
    ).toEqual({ run: 'красные' });
  }, 30_000);

  test('нет `ps` — прогон идёт, пика нет, предел памяти не держится', () => {
    const root = dir();
    writeFileSync(
      join(root, 'ok.test.ts'),
      "import { test } from 'bun:test';\ntest('t', () => Bun.sleep(700));\n",
    );
    const bin = dir();
    symlinkSync(process.execPath, join(bin, 'bun'));
    const done = apart(
      root,
      { PATH: bin },
      `const base = await runner.baseline(process.cwd(), ['ok.test.ts']);
const run = await runner.test(process.cwd(), ['ok.test.ts'], { ms: 60_000, bytes: 1 });
console.log(JSON.stringify({ ...base, run, peak: base.peak ?? 'нет' }));`,
    );
    expect(done).toEqual({ run: 'зелёные', peak: 'нет' });
  }, 30_000);

  test('`ps` есть, но отказал, — предел памяти не держится', () => {
    const root = dir();
    writeFileSync(
      join(root, 'ok.test.ts'),
      "import { test } from 'bun:test';\ntest('t', () => {});\n",
    );
    const bin = dir();
    symlinkSync(process.execPath, join(bin, 'bun'));
    writeFileSync(join(bin, 'ps'), '#!/bin/sh\nexit 1\n');
    chmodSync(join(bin, 'ps'), 0o755);
    const done = apart(
      root,
      { PATH: bin },
      `const base = await runner.baseline(process.cwd(), ['ok.test.ts']);
console.log(JSON.stringify({ run: base.run, peak: base.peak ?? 'нет' }));`,
    );
    expect(done).toEqual({ run: 'зелёные', peak: 'нет' });
  }, 30_000);

  test('пик — только своей группы, а не всех процессов', () => {
    const root = dir();
    writeFileSync(
      join(root, 'ok.test.ts'),
      "import { test } from 'bun:test';\ntest('t', () => Bun.sleep(700));\n",
    );
    // Сам запускающий держит 400 МБ: в пик прогона они не входят.
    const done = apart(
      root,
      { PATH: `${dirname(process.execPath)}:/usr/bin:/bin` },
      `const kept = Buffer.alloc(400 * 1024 * 1024, 1);
const base = await runner.baseline(process.cwd(), ['ok.test.ts']);
console.log(JSON.stringify({ peak: base.peak, held: kept.length }));`,
    );
    expect(done.peak).toBeLessThan(300 * MB);
  }, 30_000);

  test('связи файла: относительный и `#…` — реальные пути; shebang не мешает; пакет без файла — мимо', () => {
    const root = realpathSync(dir());
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'p', imports: { '#p/*': './src/*.ts' } }),
    );
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src/b.ts'), 'export const b = 1;\n');
    writeFileSync(join(root, 'src/c.ts'), 'export const c = 1;\n');
    writeFileSync(
      join(root, 'a.ts'),
      [
        '#!/usr/bin/env bun',
        "import { b } from './src/b';",
        "import { c } from '#p/c';",
        "import { readFileSync } from 'node:fs';",
        "import { x } from 'no-such-package';",
        'export const a = [b, c, readFileSync, x];',
        '',
      ].join('\n'),
    );
    const runner = new ProcessRunner(root, dir());
    expect(runner.links(join(root, 'a.ts')).imports).toEqual([
      { path: join(root, 'src/b.ts'), names: ['b'] },
      { path: join(root, 'src/c.ts'), names: ['c'] },
    ]);
    expect(runner.links(join(root, 'none.ts'))).toEqual({ imports: [] });
    // `.ts` — загрузчик `ts`: приведение `<T>x` в `tsx` не разбирается.
    writeFileSync(
      join(root, 'cast.ts'),
      "import { b } from './src/b';\nexport const n = <number>(b as unknown);\n",
    );
    expect(runner.links(join(root, 'cast.ts')).imports).toEqual([
      { path: join(root, 'src/b.ts'), names: ['b'] },
    ]);
    writeFileSync(join(root, 'src/index.ts'), "export { b } from './b';\n");
    expect(runner.links(join(root, 'src/index.ts')).entry).toEqual([
      { path: join(root, 'src/b.ts'), names: new Map([['b', 'b']]) },
    ]);
  });

  test('сквозной: изменённый файл-вход — ни строки о тестах, ни прогона', async () => {
    const root = realpathSync(dir());
    const git = (...args: string[]) =>
      Bun.spawnSync(['git', ...args], { cwd: root, stdin: 'ignore' });
    git('init', '-q');
    git('config', 'user.email', 't@t');
    git('config', 'user.name', 't');
    writeFileSync(join(root, 'deep.ts'), 'export const a = 1;\n');
    writeFileSync(join(root, 'index.ts'), "export { a } from './deep';\n");
    writeFileSync(
      join(root, 'y.test.ts'),
      "import { expect, test } from 'bun:test';\nimport { a } from './index';\ntest('a', () => expect(a).toBe(1));\n",
    );
    git('add', '.');
    git('commit', '-qm', 'base');
    writeFileSync(
      join(root, 'index.ts'),
      "export * as deep from './deep';\nexport { a } from './deep';\n",
    );
    let runs = 0;
    const runner = new (class extends ProcessRunner {
      override baseline(at: string, files: readonly string[]) {
        runs += 1;
        return super.baseline(at, files);
      }
    })(root, dir());
    const command = new MutateCommand(root, '0.26.0', runner, {
      now: () => 0,
      today: () => '2026-12-29',
    });
    const done = await command.run(['--base', 'HEAD']);
    expect(done.out).toContain(
      'Мутантов — 0: убито 0, выжило 0, отсеяно типами 0; 0.0 с.',
    );
    expect(done.out?.join('\n')).not.toContain('index.ts');
    expect(runs).toBe(0);
  }, 60_000);

  test('сквозной: мутанта убивает тест другого имени, держащий файл через цепочку импортов', async () => {
    const root = realpathSync(dir());
    const git = (...args: string[]) =>
      Bun.spawnSync(['git', ...args], { cwd: root, stdin: 'ignore' });
    git('init', '-q');
    git('config', 'user.email', 't@t');
    git('config', 'user.name', 't');
    writeFileSync(join(root, 'x.ts'), SOURCE.replace('>= 0', '> -1'));
    writeFileSync(
      join(root, 'mid.ts'),
      "import { ok } from './x';\nexport const check = ok;\n",
    );
    writeFileSync(
      join(root, 'y.test.ts'),
      "import { expect, test } from 'bun:test';\nimport { check } from './mid';\ntest('0', () => expect(check(0)).toBe(true));\n",
    );
    git('add', '.');
    git('commit', '-qm', 'base');
    writeFileSync(join(root, 'x.ts'), SOURCE);
    const command = new MutateCommand(
      root,
      '0.26.0',
      new ProcessRunner(root, dir()),
      { now: () => 0, today: () => '2026-12-18' },
    );
    const done = await command.run(['--base', 'HEAD']);
    expect(done.out).toContain(
      'Мутантов — 1: убито 1, выжило 0, отсеяно типами 0; 0.0 с.',
    );
  }, 60_000);
});
