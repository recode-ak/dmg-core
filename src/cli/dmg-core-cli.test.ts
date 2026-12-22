import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectConfig } from '../gen/project-config';
import { put } from './cli.test-kit';
import { DmgCoreCli } from './dmg-core-cli';
import type { LaunchResult } from './index';
import { PackageSource } from './package-source';

const PACKAGE_FILES: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'dmg-core', version: '1.0.0' }),
};

const LEGACY = {
  ok: false,
  messages: ['dmg-core.json переименован в .dmg/config.json — перенеси файл'],
};

const ENTRY =
  'Лист входа: node_modules/dmg-core/docs/product/entry.md — впиши строку маршрута первым абзацем файла инструкций агентов проекта; её форма — в разделе «Файл инструкций проекта» листа запуска проекта node_modules/dmg-core/docs/product/processes/launch.md';
const REMOVED_ROLES =
  '.dmg/config.json: секция roles снята (D-129) — удали её; шаги подъёма — D-129 в node_modules/dmg-core/docs/decisions.md';

let work: string;
let pkgRoot: string;
let root: string;

const read = (path: string) => readFile(join(root, path), 'utf8');
const write = (path: string, text: string) => put(root, { [path]: text });

async function cli(version = '1.0.0'): Promise<DmgCoreCli> {
  await put(pkgRoot, {
    'package.json': JSON.stringify({
      name: 'dmg-core',
      version,
      peerDependencies: { valibot: '^1.5.0' },
    }),
  });
  return new DmgCoreCli(await PackageSource.load(pkgRoot));
}

async function snapshot(): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for await (const path of new Bun.Glob('**/*').scan({
    cwd: root,
    dot: true,
  })) {
    files.set(path, await read(path));
  }
  return files;
}

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'dmg-core-cli-'));
  pkgRoot = join(work, 'pkg');
  root = join(work, 'project');
  await put(pkgRoot, PACKAGE_FILES);
  await mkdir(root);
});

afterEach(() => rm(work, { recursive: true, force: true }));

describe('init', () => {
  test('пустой проект без профиля: только .dmg/config.json с одной секцией gen, две строки вывода', async () => {
    const result = await (await cli()).init(root);
    expect(result).toEqual({
      ok: true,
      messages: [`Создан: .dmg/config.json`, ENTRY],
    });
    expect(JSON.parse(await read('.dmg/config.json'))).toEqual({
      gen: ProjectConfig.genDefaults,
    });
    expect(await readdir(root)).toEqual(['.dmg']);
  });

  test.each([
    ['без --profile', []],
    ['с --profile', ['--profile', 'single', '--name', 'acme']],
  ])('%s: dmg-core.json — отказ, ничего не записано', async (_name, argv) => {
    await write('dmg-core.json', '{}\n');
    const before = await snapshot();
    expect(await (await cli()).init(root, argv)).toEqual(LEGACY);
    expect(await snapshot()).toEqual(before);
    expect(existsSync(join(root, '.dmg'))).toBe(false);
  });

  test('конфиг уже есть: файл не тронут байт-в-байт, вывод — одна строка входа', async () => {
    const own = '{"gen":{"domain":"d/{m}","backend":"b/{m}"}}';
    await write('.dmg/config.json', own);
    expect(await (await cli()).init(root)).toEqual({
      ok: true,
      messages: [ENTRY],
    });
    expect(await read('.dmg/config.json')).toBe(own);
    expect((await readdir(root)).sort()).toEqual(['.dmg']);
  });

  test.each([
    ['без --profile', []],
    ['с --profile', ['--profile', 'single', '--name', 'acme']],
  ])(
    '%s: секция roles в конфиге — отказ D-129, ничего не записано',
    async (_name, argv) => {
      await write('.dmg/config.json', JSON.stringify({ roles: { names: [] } }));
      const before = await snapshot();
      expect(await (await cli()).init(root, argv)).toEqual({
        ok: false,
        messages: [REMOVED_ROLES],
      });
      expect(await snapshot()).toEqual(before);
    },
  );
});

describe('init --profile: без доставки', () => {
  test('каркас с AGENTS.md; в корне только каталог .dmg, копий для сред нет', async () => {
    const real = new DmgCoreCli(
      await PackageSource.load(join(import.meta.dir, '../..')),
    );
    const result = await real.init(root, [
      '--profile',
      'single',
      '--name',
      'acme',
    ]);
    expect(result.ok).toBe(true);
    expect(result.messages).toContain('Создан: AGENTS.md');
    expect(await read('AGENTS.md')).toStartWith('# acme\n');
    expect(JSON.parse(await read('.dmg/config.json'))).toEqual({
      gen: expect.any(Object),
      graph: expect.any(Object),
      docs: expect.any(Object),
    });
    const hidden = (await readdir(root)).filter((name) => name.startsWith('.'));
    expect(hidden.filter((name) => name !== '.gitignore')).toEqual(['.dmg']);
  });
});

describe('launch', () => {
  test('итог команды launch: план каркаса контура; ошибка ввода — usage; ничего не записано', async () => {
    await write('package.json', '{ "name": "@acme/bakery" }\n');
    const real = new DmgCoreCli(
      await PackageSource.load(join(import.meta.dir, '../..')),
    );
    const plan: LaunchResult = await real.launch(root);
    expect(plan.ok).toBe(true);
    expect(plan.messages.slice(0, 3)).toEqual([
      'Каркас контура: bakery, код серий BA',
      'Будет создан:',
      '  entry — llms.txt',
    ]);
    expect(await real.launch(root, ['--force'])).toEqual({
      ok: false,
      usage: true,
      messages: ['launch: неизвестный флаг --force'],
    });
    expect(await readdir(root)).toEqual(['package.json']);
  });
});

describe('gen', () => {
  test('без .dmg/config.json — раскладка по умолчанию, импорт домена относительный', async () => {
    const result = await (await cli()).gen(root, ['module', 'todo', '--write']);
    expect(result.ok).toBe(true);
    expect(result.messages).toContain(
      `Создан: ${join(root, 'src/backend/todo/todo.module.ts')}`,
    );
    expect(await read('src/platform/domain/todo/todo.module.ts')).toContain(
      "name: 'todo'",
    );
    expect(await read('src/backend/todo/todo.module.ts')).toContain(
      "import { TodoModuleDef } from '../../platform/domain/todo';",
    );
  });

  test('запись при заданном docs.generated — последней строкой подсказка пересобрать состояние; dry-run и проект без состояния — без неё', async () => {
    const HINT = 'Дальше: bun run docs:gen — состояние изменилось';
    const gen = async (module: string, ...flags: string[]) =>
      (await (await cli()).gen(root, ['module', module, ...flags])).messages;
    expect(await gen('todo', '--write')).not.toContain(HINT);
    await write(
      '.dmg/config.json',
      JSON.stringify({ docs: { generated: ['docs/state/'] } }),
    );
    expect(await gen('notes')).not.toContain(HINT);
    expect((await gen('notes', '--write')).at(-1)).toBe(HINT);
  });

  test('dmg-core.json — отказ, а не раскладка по умолчанию; ничего не записано', async () => {
    await write('dmg-core.json', '{}\n');
    const before = await snapshot();
    expect(
      await (await cli()).gen(root, ['module', 'todo', '--write']),
    ).toEqual(LEGACY);
    expect(await snapshot()).toEqual(before);
  });

  test('снятая секция в конфиге — отказ D-129, ничего не записано', async () => {
    await write('.dmg/config.json', JSON.stringify({ skills: {} }));
    const before = await snapshot();
    expect(
      await (await cli()).gen(root, ['module', 'todo', '--write']),
    ).toEqual({
      ok: false,
      messages: [
        '.dmg/config.json: секция skills снята (D-129) — удали её; шаги подъёма — D-129 в node_modules/dmg-core/docs/decisions.md',
      ],
    });
    expect(await snapshot()).toEqual(before);
  });

  test('секция gen в .dmg/config.json задаёт каталоги и импорт домена', async () => {
    await write(
      '.dmg/config.json',
      JSON.stringify({
        gen: {
          domain: 'packages/domain/src/{m}',
          backend: 'packages/{m}/src',
          domainImport: '@acme/domain/{m}',
        },
      }),
    );
    const result = await (await cli()).gen(root, ['module', 'todo', '--write']);
    expect(result.ok).toBe(true);
    expect(await read('packages/domain/src/todo/contract.ts')).toContain(
      'TodoModuleDef',
    );
    expect(await read('packages/todo/src/todo.module.ts')).toContain(
      "import { TodoModuleDef } from '@acme/domain/todo';",
    );
  });

  test('gen.package — пакет модуля с dmg-core версии пакета', async () => {
    await write(
      '.dmg/config.json',
      JSON.stringify({
        gen: {
          domain: 'domain/src/{m}',
          backend: 'modules/{m}/src',
          domainImport: '@acme/domain/{m}',
          package: '@acme/{m}',
        },
      }),
    );
    const result = await (await cli('1.2.3')).gen(root, [
      'module',
      'todo',
      '--write',
    ]);
    expect(result.ok).toBe(true);
    expect(JSON.parse(await read('modules/todo/package.json'))).toMatchObject({
      name: '@acme/todo',
      dependencies: {
        'dmg-core': '^1.2.3',
        valibot: '^1.5.0',
        '@acme/domain': 'workspace:*',
      },
    });
  });

  test('gen.package — dmg-core тем спецификатором, что объявил проект (git-тег)', async () => {
    const tag = 'github:acme/dmg-core#v1.2.3';
    await write(
      '.dmg/config.json',
      JSON.stringify({
        gen: {
          domain: 'domain/src/{m}',
          backend: 'modules/{m}/src',
          domainImport: '@acme/domain/{m}',
          package: '@acme/{m}',
        },
      }),
    );
    await write(
      'package.json',
      JSON.stringify({ name: 'acme', dependencies: { 'dmg-core': tag } }),
    );
    const result = await (await cli('1.2.3')).gen(root, [
      'module',
      'todo',
      '--write',
    ]);
    expect(result.ok).toBe(true);
    const manifest = JSON.parse(await read('modules/todo/package.json'));
    expect(manifest.dependencies['dmg-core']).toBe(tag);
  });

  test('gen.package и битый package.json проекта — спецификатор пакета, без отказа', async () => {
    await write(
      '.dmg/config.json',
      JSON.stringify({
        gen: {
          domain: 'domain/src/{m}',
          backend: 'modules/{m}/src',
          domainImport: '@acme/domain/{m}',
          package: '@acme/{m}',
        },
      }),
    );
    await write('package.json', '{ oops');
    const result = await (await cli('1.2.3')).gen(root, [
      'module',
      'todo',
      '--write',
    ]);
    expect(result.ok).toBe(true);
    const manifest = JSON.parse(await read('modules/todo/package.json'));
    expect(manifest.dependencies['dmg-core']).toBe('^1.2.3');
  });

  test('gen.package и нет версии valibot в пакете — сообщение о поставке, не исключение', async () => {
    await write(
      '.dmg/config.json',
      JSON.stringify({
        gen: {
          domain: 'domain/src/{m}',
          backend: 'modules/{m}/src',
          domainImport: '@acme/domain/{m}',
          package: '@acme/{m}',
        },
      }),
    );
    await put(pkgRoot, {
      'package.json': JSON.stringify({ name: 'dmg-core', version: '1.0.0' }),
    });
    const broken = new DmgCoreCli(await PackageSource.load(pkgRoot));
    const result = await broken.gen(root, ['module', 'todo', '--write']);
    expect(result).toEqual({
      ok: false,
      messages: [
        'Ошибка поставки dmg-core (переустанови пакет): gen.package: нет версии valibot для пакета модуля',
      ],
    });
    expect(existsSync(join(root, 'domain'))).toBe(false);
  });

  test('ошибка конфига gen — отказ с полем, ничего не записано', async () => {
    await write(
      '.dmg/config.json',
      JSON.stringify({ gen: { domain: 'src/domain' } }),
    );
    const before = await snapshot();
    expect(
      await (await cli()).gen(root, ['module', 'todo', '--write']),
    ).toEqual({
      ok: false,
      messages: ['.dmg/config.json: gen.domain — шаблон пути с {m}'],
    });
    expect(await snapshot()).toEqual(before);
  });

  test('ошибка генератора — не ok, ничего не записано', async () => {
    const result = await (await cli()).gen(root, ['uc', 'todo.task', 'add']);
    expect(result.ok).toBe(false);
    expect(result.messages[0]).toStartWith('Ошибка: Модуль «todo» не найден');
    expect(await snapshot()).toEqual(new Map());
  });
});
