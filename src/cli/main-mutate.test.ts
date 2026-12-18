import { describe, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { useTempDir } from '#core/testing/index';

// Сквозной путь `dmg-core mutate` на настоящем git и `bun test`: проект без
// зависимостей, изменённая строка против base, отчёт работы.
const MAIN = join(import.meta.dir, 'main.ts');
const temp = useTempDir('dmg-core-mutate-');

/** Свой каталог копий: мутант `sweep` не снимет копию идущего прогона */
function own(dir: string): string {
  const tmp = join(dir, '.tmp');
  mkdirSync(tmp, { recursive: true });
  return tmp;
}

function sh(...cmd: string[]) {
  const proc = Bun.spawnSync(cmd, { cwd: temp().path });
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
}

const BEFORE = 'export const adult = (age: number) => age > 17;\n';
const AFTER = 'export const adult = (age: number) => age >= 18;\n';
const TEST = [
  "import { expect, test } from 'bun:test';",
  "import { adult } from './age';",
  "test('18 — взрослый, 17 — нет', () => {",
  '  expect(adult(18)).toBe(true);',
  '  expect(adult(17)).toBe(false);',
  '});',
  '',
].join('\n');

describe('dmg-core mutate', () => {
  test('мутанты изменённой строки убиты тестами; файл цел; строка отчёта', () => {
    const dir = temp().path;
    sh('git', 'init', '-q', '-b', 'main');
    writeFileSync(join(dir, 'age.ts'), BEFORE);
    writeFileSync(join(dir, 'age.test.ts'), TEST);
    sh('git', 'add', '.');
    sh(
      'git',
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit',
      '-q',
      '-m',
      'base',
    );
    writeFileSync(join(dir, 'age.ts'), AFTER);
    const proc = Bun.spawnSync(
      ['bun', MAIN, 'mutate', '--strict', '--report', 'work/mutations.md'],
      { cwd: dir, env: { ...process.env, TMPDIR: own(dir) } },
    );
    const out = proc.stdout.toString();
    // `>=` → `>` и порог `18` → `19`, `17` (D-151)
    expect(out).toContain('Мутантов — 3: убито 3, выжило 0, отсеяно типами 0;');
    expect(proc.exitCode).toBe(0);
    expect(readFileSync(join(dir, 'age.ts'), 'utf8')).toBe(AFTER);
    expect(readFileSync(join(dir, 'work/mutations.md'), 'utf8')).toMatch(
      /\n\| \d{4}-\d{2}-\d{2} \| [0-9a-f]+ \| main \| 3 \| 3 \| 0 \| 0 \| {2}\| {2}\| [\d.]+ \| \d+\.\d+\.\d+ \|\n$/,
    );
  }, 30_000);

  test('монорепо: тест соседнего пакета держит файл через ссылку workspace — граф находит его без --tests; файл вне git — в копии', () => {
    const dir = temp().path;
    const put = (path: string, text: string) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    sh('git', 'init', '-q', '-b', 'main');
    put('.gitignore', 'node_modules\ngen.json\n');
    put('pkgs/dom/age.ts', BEFORE);
    put('pkgs/dom/package.json', '{"name":"@x/dom"}');
    put(
      'pkgs/app/use.test.ts',
      TEST.replace("'./age'", "'@x/dom/age'")
        .replace("test('18", "import gen from '../../gen.json';\ntest('18")
        .replace(
          '  expect(adult(18))',
          '  expect(gen.ok).toBe(true);\n  expect(adult(18))',
        ),
    );
    sh('git', 'add', '.');
    sh(
      'git',
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit',
      '-q',
      '-m',
      'base',
    );
    put('gen.json', '{"ok":true}');
    mkdirSync(join(dir, 'node_modules/@x'), { recursive: true });
    symlinkSync('../../pkgs/dom', join(dir, 'node_modules/@x/dom'));
    put('pkgs/dom/age.ts', AFTER);
    const proc = Bun.spawnSync(['bun', MAIN, 'mutate', '--strict'], {
      cwd: dir,
      env: { ...process.env, TMPDIR: own(dir) },
    });
    expect(proc.stdout.toString()).toContain(
      'Мутантов — 3: убито 3, выжило 0, отсеяно типами 0;',
    );
    expect(proc.exitCode).toBe(0);
  }, 30_000);
});
