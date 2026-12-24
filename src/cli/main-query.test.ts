import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/index';
import { QueryText } from '../graph/query/query-text';
import { put } from './cli.test-kit';

const MAIN = join(import.meta.dir, 'main.ts');
const EXAMPLE = join(import.meta.dir, '../testing/example/example.graph.ts');
const CREATE_TASK = 'example/todo/createTask';

const temp = useTempDir('dmg-core-query-cli-');

/** Процесс `bun main.ts <команда> …` в каталоге проекта без package.json. */
function run(...args: string[]) {
  const proc = Bun.spawnSync(['bun', MAIN, ...args], { cwd: temp().path });
  return {
    code: proc.exitCode,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

describe('dmg-core show / who-calls / impact: проводка main.ts', () => {
  test('show, who-calls, impact: код 0, stderr пуст, stdout оканчивается границей', () => {
    for (const name of ['show', 'who-calls', 'impact']) {
      const result = run(name, CREATE_TASK, EXAMPLE);
      expect(result.code).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout.trimEnd()).toEndWith(QueryText.BOUNDARY);
    }
  });

  test('неизвестный id — код 1, «нет узла» в stderr, stdout пуст', () => {
    const result = run('show', 'createRevew', EXAMPLE);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('show: нет узла «createRevew»');
    expect(result.stdout).toBe('');
  });

  test('--json — одна строка stdout, разбирается, stderr пуст', () => {
    const result = run('impact', CREATE_TASK, EXAMPLE, '--json');
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout.endsWith('\n')).toBe(true);
    expect(result.stdout.trimEnd()).not.toContain('\n');
    expect(JSON.parse(result.stdout).target.id).toBe(CREATE_TASK);
  });

  test('неизвестный флаг — код 2, в справке три новые строки', () => {
    const result = run('show', CREATE_TASK, EXAMPLE, '--color');
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('show: ');
    expect(result.stderr).toContain('--color');
    for (const line of [
      'dmg-core show <id> [<файл>] [--json]',
      'dmg-core who-calls <id> [<файл>] [--json]',
      'dmg-core impact <id> [<файл>] [--json]',
    ]) {
      expect(result.stderr).toContain(line);
    }
    expect(result.stdout).toBe('');
  });

  test('без аргумента файла при graph.app в конфиге — код 0', async () => {
    await put(temp().path, {
      '.dmg/config.json': JSON.stringify({ graph: { app: 'app.graph.ts' } }),
      'app.graph.ts': `export { default } from '${EXAMPLE}';\n`,
    });
    const result = run('show', CREATE_TASK);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
  });
});
