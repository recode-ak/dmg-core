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

/** Репо-образец: поставляется `src` без тестов; рабочее — рядом. */
function sampleRepo(): void {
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
});
