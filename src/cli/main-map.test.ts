import { describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/index';

const MAIN = join(import.meta.dir, 'main.ts');
const USAGE_MAP = 'dmg-core map <манифест> --check';
const MANIFEST = { name: 'demo', instances: { bus: { title: 'Шина' } } };

const temp = useTempDir('dmg-core-map-cli-');

/** Процесс `bun main.ts map …` в каталоге без `package.json` и приложения */
function run(...args: string[]) {
  const proc = Bun.spawnSync(['bun', MAIN, 'map', ...args], {
    cwd: temp().path,
  });
  return {
    code: proc.exitCode,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

function write(name: string, text: string): void {
  writeFileSync(temp().file(name), text);
}

describe('dmg-core map', () => {
  test('--check годного манифеста — код 0', () => {
    write('server.json', JSON.stringify(MANIFEST));
    const result = run('server.json', '--check');
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(
      'server.json: манифест в порядке, экземпляров — 1\n',
    );
    expect(result.code).toBe(0);
  });

  test('негодный манифест — все ошибки, код 1 без справки и стека', () => {
    write('server.json', '{"instances":{"bus":{"titel":"Шина"}}}');
    const result = run('--check', 'server.json');
    expect(result.stderr).toBe(
      'name — поле обязательно\ninstances.bus.titel — нет такого поля — похоже на «title»\n',
    );
    expect(result.stdout).toBe('');
    expect(result.code).toBe(1);
  });

  test('ошибка разбора — место в файле, код 1', () => {
    write('server.json', '{\n "name":"demo"\n "instances":{}}');
    const result = run('server.json', '--check');
    expect(result.stderr).toStartWith('server.json:3:2 — ');
    expect(result.code).toBe(1);
  });

  test('нет файла — код 1', () => {
    const result = run('server.json', '--check');
    expect(result.stderr).toBe('map: нет файла server.json\n');
    expect(result.code).toBe(1);
  });

  test.each([
    [[], 'map: нужен файл манифеста сервера'],
    [['--check'], 'map: нужен файл манифеста сервера'],
    [['server.json'], 'map: нужен --check'],
    [['server.json', '--check', 'b.json'], 'map: лишний аргумент b.json'],
    [['server.json', '--checks'], 'map: неизвестный флаг --checks'],
    [['server.json', '--graphs', 'g'], 'map: неизвестный флаг --graphs'],
    [['server.json', '--check', '--out', 'o'], 'map: неизвестный флаг --out'],
    [['server.json', '--snapshot', 's'], 'map: неизвестный флаг --snapshot'],
    [['server.json', '--open'], 'map: неизвестный флаг --open'],
  ])('ошибка ввода: %j — код 2 и справка', (args, message) => {
    const result = run(...args);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
    expect(result.stderr).toContain(USAGE_MAP);
  });
});
