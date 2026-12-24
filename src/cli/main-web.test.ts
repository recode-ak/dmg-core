import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/index';

const MAIN = join(import.meta.dir, 'main.ts');
const EXAMPLE = join(import.meta.dir, '../testing/example/example.graph.ts');
const USAGE_WEB = 'dmg-core web [<файл>] [--from <graph.json>] [--out <путь>]';

const temp = useTempDir('dmg-core-web-cli-');

/** Процесс `bun main.ts <команда> …` в каталоге проекта. */
function run(...args: string[]) {
  const proc = Bun.spawnSync(['bun', MAIN, ...args], { cwd: temp().path });
  return {
    code: proc.exitCode,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

function path(name: string): string {
  return join(temp().path, name);
}

function writeProject(): void {
  writeFileSync(
    path('package.json'),
    JSON.stringify({ name: 'demo', version: '1.2.3' }),
  );
}

describe('dmg-core web', () => {
  test('файл приложения: страница — в .dmg/graph.html', () => {
    writeProject();
    const result = run('web', EXAMPLE);
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(
      /^Записан: \.dmg\/graph\.html \(узлов — \d+, рёбер — \d+, \d+ КБ\)/,
    );
    const html = readFileSync(path('.dmg/graph.html'), 'utf8');
    expect(html).toStartWith('<!doctype html>');
    expect(html).toContain('"name":"example"');
  });

  test('--from: из готового документа — та же страница, в --out', () => {
    writeProject();
    expect(run('graph', EXAMPLE).code).toBe(0);
    expect(run('web', EXAMPLE).code).toBe(0);
    const result = run(
      'web',
      '--from',
      '.dmg/graph.json',
      '--out',
      'out/граф.html',
    );
    expect(result.code).toBe(0);
    expect(readFileSync(path('out/граф.html'), 'utf8')).toBe(
      readFileSync(path('.dmg/graph.html'), 'utf8'),
    );
  });

  test('без файла — graph.app из конфига, как у graph', () => {
    writeProject();
    const result = run('web');
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('graph.app');
    expect(result.stderr).toContain(USAGE_WEB);
  });

  test.each([
    [['--from', 'нет.json'], 'web: нет файла нет.json'],
    [['--from', 'text.json'], 'web: text.json — не JSON'],
    [['--from', 'other.json'], 'web: other.json — не документ графа формата 1'],
    [['--from', 'no-app.json'], 'web: no-app.json — не документ графа'],
    [['--from', 'no-props.json'], 'web: no-props.json — не документ графа'],
  ])('источник не годится: %j — код 1 без стека', (args, message) => {
    writeFileSync(path('text.json'), 'граф');
    writeFileSync(path('other.json'), '{"format":2,"nodes":[]}');
    const empty = { format: 1, providers: [], edges: [] };
    writeFileSync(path('no-app.json'), JSON.stringify({ ...empty, nodes: [] }));
    const node = { id: 'a', kind: 'app', label: 'А', description: '' };
    const app = { name: 'a', version: '1' };
    writeFileSync(
      path('no-props.json'),
      JSON.stringify({ ...empty, app, nodes: [node] }),
    );
    const result = run('web', ...args);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(message);
    expect(result.stderr).not.toMatch(/^\s+at /m);
    expect(existsSync(path('.dmg/graph.html'))).toBe(false);
  });

  test.each([
    [['--out'], 'web: у флага --out нет значения'],
    [['--from', '--out'], 'web: у флага --from нет значения'],
    [['--open'], 'web: неизвестный флаг --open'],
    [['a.ts', 'b.ts'], 'web: лишний аргумент b.ts'],
    [['a.ts', '--from', 'g.json'], 'web: файл приложения и --from вместе'],
  ])('ошибка ввода: %j — код 2 и справка', (args, message) => {
    const result = run('web', ...args);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
    expect(result.stderr).toContain(USAGE_WEB);
  });
});
