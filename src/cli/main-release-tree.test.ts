import { describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/index';

const MAIN = join(import.meta.dir, 'main.ts');
const temp = useTempDir('dmg-core-release-tree-');

function sh(cwd: string, ...cmd: string[]) {
  const proc = Bun.spawnSync(cmd, { cwd });
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
  return proc.stdout.toString().trim();
}

function run(...args: string[]) {
  return runIn(temp().path, ...args);
}

function runIn(cwd: string, ...args: string[]) {
  const proc = Bun.spawnSync(['bun', MAIN, 'release-tree', ...args], { cwd });
  return {
    code: proc.exitCode,
    stdout: proc.stdout.toString().trim(),
    stderr: proc.stderr.toString(),
  };
}

/** Журнал выпусков образца: раздел версии `1.0.0`, «Готовится» пуст */
const JOURNAL = [
  '# Журнал выпусков',
  '',
  '## Готовится',
  '',
  '## [1.0.0] — 2026-01-01',
  '',
  '**Ломает:** ничего.',
  '',
  '- первая строка',
  '- вторая строка',
  '',
  '## [0.9.0] — 2025-12-01',
  '',
  '- старое',
  '',
].join('\n');

/**
 * Репо-образец: поставляется `src` без тестов; рабочее — рядом. `journal` —
 * текст `CHANGELOG.md` (вне поставки); `null` — файла нет.
 */
function sampleRepo(journal: string | null = JOURNAL): void {
  const dir = temp().path;
  sh(dir, 'git', 'init', '-q', '-b', 'main');
  sh(dir, 'git', 'config', 'user.email', 't@t');
  sh(dir, 'git', 'config', 'user.name', 't');
  mkdirSync(join(dir, 'src'));
  mkdirSync(join(dir, 'work'));
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'sample',
      version: '1.0.0',
      files: ['src', '!src/**/*.test.ts'],
    }),
  );
  writeFileSync(join(dir, 'src/a.ts'), 'export const a = 1;\n');
  writeFileSync(join(dir, 'src/a.test.ts'), '// test\n');
  writeFileSync(join(dir, 'work/w.md'), 'work\n');
  writeFileSync(join(dir, 'AGENTS.md'), 'agents\n');
  if (journal !== null) writeFileSync(join(dir, 'CHANGELOG.md'), journal);
  sh(dir, 'git', 'add', '-A');
  sh(dir, 'git', 'commit', '-q', '-m', 'main 1');
}

const files = (dir: string, rev: string) =>
  sh(dir, 'git', 'ls-tree', '-r', '--name-only', rev).split('\n');

describe('dmg-core release-tree', () => {
  test('коммит выпуска: дерево — только поставляемое, родитель — main; sha в stdout, ветка не тронута', () => {
    sampleRepo();
    const dir = temp().path;
    const done = run();
    expect(done.code).toBe(0);
    expect(files(dir, done.stdout)).toEqual(['package.json', 'src/a.ts']);
    expect(sh(dir, 'git', 'rev-list', '--parents', '-n1', done.stdout)).toBe(
      `${done.stdout} ${sh(dir, 'git', 'rev-parse', 'HEAD')}`,
    );
    expect(sh(dir, 'git', 'branch', '--list', 'release')).toBe('');
  });

  test('--branch: второй выпуск — родители прошлый выпуск и main; verify зелёный', () => {
    sampleRepo();
    const dir = temp().path;
    const first = run('--branch', 'release').stdout;
    expect(sh(dir, 'git', 'rev-parse', 'release')).toBe(first);
    writeFileSync(join(dir, 'src/a.ts'), 'export const a = 2;\n');
    sh(dir, 'git', 'commit', '-q', '-am', 'main 2');
    const second = run('--branch', 'release').stdout;
    const main2 = sh(dir, 'git', 'rev-parse', 'main');
    expect(sh(dir, 'git', 'rev-list', '--parents', '-n1', second)).toBe(
      `${second} ${first} ${main2}`,
    );
    expect(sh(dir, 'git', 'rev-parse', 'release')).toBe(second);
    expect(run('--verify', second).code).toBe(0);
  });

  test('--verify: рабочий файл в дереве выпуска — отказ', () => {
    sampleRepo();
    const dir = temp().path;
    const main1 = sh(dir, 'git', 'rev-parse', 'HEAD');
    // Коммит с лишним деревом (как до этой работы: всё дерево main).
    const bad = sh(
      dir,
      'git',
      'commit-tree',
      sh(dir, 'git', 'rev-parse', 'HEAD^{tree}'),
      '-p',
      main1,
      '-m',
      'bad',
    );
    const done = run('--verify', bad);
    expect(done.code).toBe(1);
    expect(done.stderr).toContain('не совпадает');
  });

  test('не пакет или нет коммита — код 1; неизвестный флаг — код 2', () => {
    expect(run().code).toBe(1);
    expect(run('--nope').code).toBe(2);
  });

  test('исполняемый бит сохраняется, запуск из подкаталога — от корня репо', () => {
    sampleRepo();
    const dir = temp().path;
    chmodSync(join(dir, 'src/a.ts'), 0o755);
    sh(dir, 'git', 'commit', '-q', '-am', 'bin');
    const done = runIn(join(dir, 'src'));
    expect(done.code).toBe(0);
    expect(sh(dir, 'git', 'ls-tree', done.stdout, 'src/a.ts')).toStartWith(
      '100755',
    );
  });

  test('--branch: main и текущая ветка не принимают коммит выпуска', () => {
    sampleRepo();
    const done = run('--branch', 'main');
    expect(done.code).toBe(1);
    expect(done.stderr).toContain('ветка разработки');
  });

  test('прошлый выпуск — origin/release, если локальной release нет', () => {
    sampleRepo();
    const dir = temp().path;
    const first = run().stdout;
    sh(dir, 'git', 'update-ref', 'refs/remotes/origin/release', first);
    const second = run().stdout;
    expect(sh(dir, 'git', 'rev-list', '--parents', '-n1', second)).toBe(
      `${second} ${first} ${sh(dir, 'git', 'rev-parse', 'HEAD')}`,
    );
  });

  test('--branch: раздел версии журнала — в сообщении коммита выпуска', () => {
    sampleRepo();
    const dir = temp().path;
    const done = run('--branch', 'release');
    expect(done.code).toBe(0);
    expect(sh(dir, 'git', 'log', '-1', '--format=%B', done.stdout)).toBe(
      'release v1.0.0\n\n**Ломает:** ничего.\n\n- первая строка\n- вторая строка',
    );
  });

  test('--branch: нет CHANGELOG.md в коммите — отказ, ветка не создана', () => {
    sampleRepo(null);
    const dir = temp().path;
    const done = run('--branch', 'release');
    expect(done.code).toBe(1);
    expect(done.stdout).toBe('');
    expect(done.stderr).toContain(
      'CHANGELOG.md: нет файла в коммите выпуска — заведи журнал выпусков с разделом «## [1.0.0] — <дата>»',
    );
    expect(sh(dir, 'git', 'branch', '--list', 'release')).toBe('');
  });

  test('--branch: верхний раздел версии журнала не равен версии пакета — отказ', () => {
    sampleRepo(
      JOURNAL.replace('## [1.0.0] — 2026-01-01', '## [0.9.5] — 2026-01-01'),
    );
    const dir = temp().path;
    const done = run('--branch', 'release');
    expect(done.code).toBe(1);
    expect(done.stderr).toContain(
      'CHANGELOG.md: верхний раздел версии — [0.9.5], версия пакета — 1.0.0: верхним должен стоять раздел «## [1.0.0] — <дата>» — добавь его или поправь version в package.json',
    );
    expect(sh(dir, 'git', 'branch', '--list', 'release')).toBe('');
  });

  test('--branch: раздел версии без строк — отказ', () => {
    sampleRepo(
      JOURNAL.replace(
        '**Ломает:** ничего.\n\n- первая строка\n- вторая строка\n\n',
        '',
      ),
    );
    const done = run('--branch', 'release');
    expect(done.code).toBe(1);
    expect(done.stderr).toContain(
      'CHANGELOG.md: раздел версии [1.0.0] пуст — впиши строки изменений выпуска',
    );
  });

  test('--branch: заголовки в блоках кода — не разделы журнала', () => {
    sampleRepo(
      JOURNAL.replace(
        '## Готовится\n',
        '```md\n## Готовится\n- образец строки\n```\n\n## Готовится\n',
      ).replace(
        '- вторая строка\n',
        '- вторая строка\n\n```md\n## пример\n```\n\n- третья строка\n',
      ),
    );
    const dir = temp().path;
    const done = run('--branch', 'release');
    expect(done.code).toBe(0);
    expect(sh(dir, 'git', 'log', '-1', '--format=%B', done.stdout)).toBe(
      'release v1.0.0\n\n**Ломает:** ничего.\n\n- первая строка\n- вторая строка\n\n```md\n## пример\n```\n\n- третья строка',
    );
  });

  test('--branch: журнал с переводами строк CRLF — сообщение коммита без `\\r`', () => {
    sampleRepo(JOURNAL.replaceAll('\n', '\r\n'));
    const dir = temp().path;
    const done = run('--branch', 'release');
    expect(done.code).toBe(0);
    expect(sh(dir, 'git', 'log', '-1', '--format=%B', done.stdout)).toBe(
      'release v1.0.0\n\n**Ломает:** ничего.\n\n- первая строка\n- вторая строка',
    );
  });

  test('--branch: в журнале нет ни одного раздела версии — отказ', () => {
    sampleRepo('# Журнал выпусков\n\n## Готовится\n');
    const done = run('--branch', 'release');
    expect(done.code).toBe(1);
    expect(done.stderr).toContain('CHANGELOG.md: нет раздела версии');
  });

  test('--branch: раздел «Готовится» не пуст — отказ', () => {
    sampleRepo(
      JOURNAL.replace('## Готовится\n', '## Готовится\n\n- забытая строка\n'),
    );
    const dir = temp().path;
    const done = run('--branch', 'release');
    expect(done.code).toBe(1);
    expect(done.stderr).toContain(
      'CHANGELOG.md: раздел «Готовится» не пуст — перенеси его строки в раздел версии «## [1.0.0] — <дата>»',
    );
    expect(sh(dir, 'git', 'branch', '--list', 'release')).toBe('');
  });

  test('--branch: «Готовится» с припиской в заголовке и строками — тот же отказ', () => {
    sampleRepo(
      JOURNAL.replace(
        '## Готовится\n',
        '## Готовится (1.1.0)\n\n- забытая строка\n',
      ),
    );
    const done = run('--branch', 'release');
    expect(done.code).toBe(1);
    expect(done.stderr).toContain('CHANGELOG.md: раздел «Готовится» не пуст');
  });

  test('--branch: журнал без раздела «Готовится» — выпуск собирается', () => {
    sampleRepo(JOURNAL.replace('## Готовится\n\n', ''));
    expect(run('--branch', 'release').code).toBe(0);
  });

  test('без --branch и с --verify журнал не нужен: сухой прогон и сверка прежнего выпуска — как были', () => {
    sampleRepo(null);
    const dir = temp().path;
    const dry = run();
    expect(dry.code).toBe(0);
    expect(sh(dir, 'git', 'log', '-1', '--format=%B', dry.stdout)).toBe(
      'release v1.0.0',
    );
    expect(run('--verify', dry.stdout).code).toBe(0);
  });
});
