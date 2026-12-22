import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const INIT_ENTRY =
  'Лист входа: node_modules/dmg-core/docs/product/entry.md — впиши строку маршрута первым абзацем файла инструкций агентов проекта; её форма — в разделе «Файл инструкций проекта» листа запуска проекта node_modules/dmg-core/docs/product/processes/launch.md';
const MAIN = join(import.meta.dir, 'main.ts');
let root: string;

function run(...args: string[]) {
  const proc = Bun.spawnSync(['bun', MAIN, ...args], { cwd: root });
  return {
    code: proc.exitCode,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dmg-core-main-'));
});

afterEach(() => rm(root, { recursive: true, force: true }));

const SYNC_REMOVED =
  'dmg-core sync снят (D-129): убери его из check проекта; шаги подъёма — D-129 в node_modules/dmg-core/docs/decisions.md';

describe('dmg-core sync снят', () => {
  test.each([[['sync']], [['sync', '--check']]])(
    '%j: код 2, одна строка в stderr, без справки, stdout пуст, файлов нет',
    async (args) => {
      const result = run(...args);
      expect(result.code).toBe(2);
      expect(result.stderr).toBe(`${SYNC_REMOVED}\n`);
      expect(result.stdout).toBe('');
      expect(await readdir(root)).toEqual([]);
    },
  );

  test('битый .dmg/config.json не мешает подсказке: конфиг не читается и не тронут', async () => {
    await mkdir(join(root, '.dmg'));
    await writeFile(join(root, '.dmg/config.json'), 'не json');
    const result = run('sync', '--check');
    expect(result.code).toBe(2);
    expect(result.stderr).toBe(`${SYNC_REMOVED}\n`);
    expect(result.stdout).toBe('');
    expect(await readFile(join(root, '.dmg/config.json'), 'utf8')).toBe(
      'не json',
    );
  });
});

describe('init без профиля', () => {
  test('создан конфиг только с gen, две строки в stdout, в корне только .dmg; повтор — одна строка', async () => {
    const first = run('init');
    expect(first).toMatchObject({ code: 0, stderr: '' });
    expect(first.stdout).toBe(`Создан: .dmg/config.json\n${INIT_ENTRY}\n`);
    expect(await readdir(root)).toEqual(['.dmg']);
    expect(
      Object.keys(
        JSON.parse(await readFile(join(root, '.dmg/config.json'), 'utf8')),
      ),
    ).toEqual(['gen']);
    const again = run('init');
    expect(again).toMatchObject({ code: 0, stderr: '' });
    expect(again.stdout).toBe(`${INIT_ENTRY}\n`);
  });

  test('старый конфиг (секция instructions) — код 1, отказ D-129, ничего не добавлено', async () => {
    await mkdir(join(root, '.dmg'));
    await writeFile(
      join(root, '.dmg/config.json'),
      JSON.stringify({ instructions: 'AGENTS.md' }),
    );
    const result = run('init');
    expect(result.code).toBe(1);
    expect(result.stderr).toBe(
      '.dmg/config.json: секция instructions снята (D-129) — удали её; шаги подъёма — D-129 в node_modules/dmg-core/docs/decisions.md\n',
    );
    expect(result.stdout).toBe('');
    expect(await readdir(root)).toEqual(['.dmg']);
  });
});

test('неизвестная команда — код 2 и справка', () => {
  const result = run('deploy');
  expect(result.code).toBe(2);
  expect(result.stderr).toContain('Использование: dmg-core init | gen <вид>');
});

test('gen: план по умолчанию — dry-run, пути от корня проекта', () => {
  const result = run('gen', 'module', 'todo');
  expect(result.code).toBe(0);
  expect(result.stdout).toContain(
    'Будет создан: src/backend/todo/todo.module.ts',
  );
  expect(result.stdout).toContain('Это dry-run.');
});

test('gen: ошибка ввода — код 1', () => {
  const result = run('gen', 'widget', 'todo');
  expect(result.code).toBe(1);
  expect(result.stderr).toContain('Неизвестный вид «widget»');
});

describe('init --profile', () => {
  async function snapshot(): Promise<string[]> {
    const paths: string[] = [];
    for await (const path of new Bun.Glob('**/*').scan({
      cwd: root,
      dot: true,
    }))
      paths.push(`${path}:${await readFile(join(root, path), 'utf8')}`);
    return paths.sort();
  }

  for (const [profile, entry] of [
    ['single', 'src/runners/cli/main.ts'],
    ['monorepo', 'runners/cli/src/main.ts'],
  ] as const) {
    test(`${profile}: каркас записан с AGENTS.md, копий для сред нет, sync снят`, async () => {
      const result = run('init', '--profile', profile, '--name', 'acme');
      expect(result).toMatchObject({ code: 0, stderr: '' });
      expect(result.stdout).toStartWith(`Каркас ${profile}: acme\n`);
      expect(result.stdout).toContain(`Создан: ${entry}`);
      expect(result.stdout).toContain('Создан: AGENTS.md');
      expect(result.stdout).toContain('Создан: docs/product/index.md');
      expect(result.stdout).toEndWith(
        'Дальше: bun install, bun run docs:gen, bun run check; затем:\n  разработчик — скажи агенту «настрой проект» (запуск проекта);\n  после него владелец — скажи агенту «опиши продукт» (описание продукта)\n',
      );
      expect(existsSync(join(root, entry))).toBe(true);
    });
  }

  test('--dry-run — план в stdout, ничего не записано', async () => {
    const result = run(
      'init',
      '--profile',
      'single',
      '--name',
      'acme',
      '--dry-run',
    );
    expect(result.code).toBe(0);
    expect(result.stdout).toStartWith('Каркас single: acme\n');
    expect(result.stdout).toContain('Будет создан: .dmg/config.json');
    expect(await snapshot()).toEqual([]);
  });

  test('коллизия .dmg/config.json — код 1, каталог как до запуска', async () => {
    await mkdir(join(root, '.dmg'));
    await writeFile(join(root, '.dmg/config.json'), '{}\n');
    const before = await snapshot();
    const result = run('init', '--profile', 'single', '--name', 'acme');
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('.dmg/config.json');
    expect(await snapshot()).toEqual(before);
  });

  test('dmg-core.json — код 1, текст про переименование, каталог как до запуска', async () => {
    await writeFile(join(root, 'dmg-core.json'), '{}\n');
    const before = await snapshot();
    const result = run('init', '--profile', 'single', '--name', 'acme');
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      'dmg-core.json переименован в .dmg/config.json',
    );
    expect(await snapshot()).toEqual(before);
  });

  test('ошибка ввода — код 1, stderr, ничего не записано', async () => {
    for (const args of [
      ['--profile', 'web'],
      ['--profile'],
      ['--name', 'acme'],
      ['--profile', 'single', 'extra'],
    ]) {
      const result = run('init', ...args);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain('Ошибка:');
      expect(await snapshot()).toEqual([]);
    }
  });

  test('package.json после bun add — слит с каркасом', async () => {
    await writeFile(
      join(root, 'package.json'),
      '{\n  "dependencies": {\n    "dmg-core": "^0.1.0"\n  }\n}\n',
    );
    const result = run('init', '--profile', 'single', '--name', 'acme');
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Дополнен: package.json');
    const manifest = JSON.parse(
      await readFile(join(root, 'package.json'), 'utf8'),
    );
    expect(manifest.name).toBe('acme');
    expect(manifest.dependencies['dmg-core']).toBe('^0.1.0');
    expect(manifest.dependencies.valibot).toBeDefined();
  });
});
