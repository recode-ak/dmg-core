import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installProvider, linkExampleProvider, put } from './cli.test-kit';
import { DmgCoreCli } from './dmg-core-cli';
import { PackageSource } from './package-source';

// `gen` с поставщиками (`providers` в .dmg/config.json).
// `node_modules` проекта собирается до первого вызова CLI: промах
// `Bun.resolveSync` кэшируется на процесс, «поставили после» не моделируем.

const PROVIDERS = '.dmg/config.json: providers';
const notFound = (name: string) =>
  `${PROVIDERS} — пакет «${name}» не найден от корня проекта (нет входа ${name}/dmg-core)`;

let work: string;
let pkgRoot: string;
let root: string;

const read = (path: string) => readFile(join(root, path), 'utf8');
const write = (path: string, text: string) => put(root, { [path]: text });
const config = (body: object) =>
  write('.dmg/config.json', JSON.stringify(body));
const install = (name: string, files?: Record<string, string>) =>
  installProvider(root, name, files);

/** Временный `dmg-core` */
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

/** Файлы проекта без `node_modules` */
async function snapshot(): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for await (const path of new Bun.Glob('**/*').scan({
    cwd: root,
    dot: true,
  })) {
    if (path.startsWith('node_modules/')) continue;
    files.set(path, await read(path));
  }
  return files;
}

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'dmg-core-providers-'));
  pkgRoot = join(work, 'pkg');
  root = join(work, 'project');
  await mkdir(root);
});

afterEach(() => rm(work, { recursive: true, force: true }));

// `gen` с видами поставщиков. Пути вида, вывод и тексты подсказки — в
// `gen/main.test.ts`, форма входа — в `provider-package.test.ts`, конфликты
// и подсказка — в `gen/gen-kinds.test.ts`: здесь сквозные сценарии CLI.
describe('gen: поставщики', () => {
  const UNIT_LAYERS = {
    'example-unit': { dir: 'units/{m}/src', package: '@acme/{m}-unit' },
  };

  /** Вход поставщика с видами names без импорта `dmg-core` (из `node_modules` проекта он не резолвится) */
  const entry = (...names: string[]) =>
    `export const gen = { kinds: [${names
      .map(
        (name) =>
          `{ name: '${name}', usage: '', plan: () => ({ files: [], edits: [] }) }`,
      )
      .join(', ')}] };\n`;

  /** Фикстура-поставщик и слой `example-unit` в конфиге проекта */
  async function withExample() {
    await linkExampleProvider(root);
    await config({ providers: ['example-provider'], layers: UNIT_LAYERS });
  }

  test('вид фикстуры с --write: файлы созданы, зависимость вписана в package.json корня', async () => {
    await withExample();
    await write('package.json', '{ "name": "acme" }');

    const result = await (await cli()).gen(root, [
      'example-unit',
      'stream',
      '--write',
    ]);

    expect(result.ok).toBe(true);
    expect(result.messages).toContain(
      `Создан: ${join(root, 'units/stream/src/index.ts')}`,
    );
    expect(result.messages).toContain(
      `Создан: ${join(root, 'units/stream/package.json')}`,
    );
    expect(JSON.parse(await read('package.json')).dependencies).toEqual({
      '@acme/stream-unit': 'workspace:*',
    });
  });

  test('вид поставщика берёт скрипты пакета из gen.packageScripts проекта', async () => {
    await linkExampleProvider(root);
    await config({
      providers: ['example-provider'],
      layers: UNIT_LAYERS,
      gen: { packageScripts: { check: 'bun run check:w {m}' } },
    });

    const result = await (await cli()).gen(root, [
      'example-unit',
      'stream',
      '--write',
    ]);

    expect(result.ok).toBe(true);
    expect(JSON.parse(await read('units/stream/package.json')).scripts).toEqual(
      { check: 'bun run check:w stream' },
    );
  });

  test('слоя нет в layers: отказ называет вид, пакет и путь к его llms.txt', async () => {
    await installProvider(root, 'fx', {
      'llms.txt': '# fx\n',
      'dmg-core.ts':
        "export const gen = { kinds: [{ name: 'screen', usage: '', plan: (_args, { layout }) => layout.layerDir('ui', 'todo') }] };\n",
    });
    await config({ providers: ['fx'] });

    const result = await (await cli()).gen(root, ['screen', '--write']);

    expect(result).toEqual({
      ok: false,
      messages: [
        'Ошибка: слой «ui» не задан в .dmg/config.json (layers) — его просит вид «screen» пакета fx; как подключить — node_modules/fx/llms.txt',
      ],
    });
  });

  test('свой вид работает как раньше, вид поставщика на него не влияет', async () => {
    await withExample();

    const result = await (await cli()).gen(root, ['module', 'todo', '--write']);

    expect(result.ok).toBe(true);
    expect(result.messages[0]).toStartWith('Раскладка:');
    expect(await read('src/platform/domain/todo/todo.module.ts')).toContain(
      "name: 'todo'",
    );
  });

  test('конфликт видов — отказ с владельцами в порядке providers, ничего не записано', async () => {
    await install('p', { 'dmg-core.ts': entry('module') });
    await config({ providers: ['p'] });
    const before = await snapshot();

    expect(
      await (await cli()).gen(root, ['module', 'todo', '--write']),
    ).toEqual({
      ok: false,
      messages: [`${PROVIDERS} — вид «module» есть у dmg-core и p`],
    });
    expect(await snapshot()).toEqual(before);

    await install('kit-a', { 'dmg-core.ts': entry('x') });
    await install('kit-b', { 'dmg-core.ts': entry('x') });
    await config({ providers: ['kit-a', 'kit-b'] });

    expect(await (await cli()).gen(root, ['x'])).toEqual({
      ok: false,
      messages: [`${PROVIDERS} — вид «x» есть у kit-a и kit-b`],
    });
  });

  test('поставщик не установлен: gen — отказ «не найден», ничего не записано', async () => {
    await config({ providers: ['ghost'] });
    const before = await snapshot();

    expect(
      await (await cli()).gen(root, ['module', 'todo', '--write']),
    ).toEqual({ ok: false, messages: [notFound('ghost')] });
    expect(await snapshot()).toEqual(before);
  });

  test('сломанный вход: gen отказывает, ничего не записано', async () => {
    await install('p', { 'dmg-core.ts': "throw new Error('boom');\n" });
    await config({ providers: ['p'] });
    const before = await snapshot();

    expect(
      await (await cli()).gen(root, ['module', 'todo', '--write']),
    ).toEqual({
      ok: false,
      messages: ['Ошибка поставки p: вход p/dmg-core не загружается — boom'],
    });
    expect(await snapshot()).toEqual(before);
  });
});
