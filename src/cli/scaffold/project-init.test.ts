import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'bun:test';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { GenError } from '../../gen/cli';
import { installProvider, linkExampleProvider } from '../cli.test-kit';
import { PackageSource } from '../package-source';
import { ProviderError } from '../provider-package';
import { ProjectInit } from './project-init';
import { ProjectScaffold } from './project-scaffold';
import type { InitOptions } from './project-scaffold.types';

// Каркас в каталог проекта: имя проекта, dry-run, запись без перезаписи,
// слияние существующего package.json.

const PACKAGE_ROOT = join(import.meta.dir, '../../..');

let pkg: PackageSource;
let work: string;
let root: string;

beforeAll(async () => {
  pkg = await PackageSource.load(PACKAGE_ROOT);
});

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'project-init-'));
  root = join(work, 'my-school');
  await mkdir(root);
});

afterEach(() => rm(work, { recursive: true, force: true }));

const run = (options: Partial<InitOptions> = {}) =>
  new ProjectInit(pkg).run(root, {
    profile: 'single',
    dryRun: false,
    ...options,
  });

const read = (path: string) => readFile(join(root, path), 'utf8');

async function put(path: string, text: string) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}

const text = (data: object) => `${JSON.stringify(data, null, 2)}\n`;

async function snapshot(): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for await (const path of new Bun.Glob('**/*').scan({ cwd: root, dot: true }))
    files.set(path, await read(path));
  return files;
}

async function failure(options: Partial<InitOptions> = {}): Promise<string> {
  const error = await run(options).then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(GenError);
  return (error as GenError).message;
}

describe('ProjectInit: имя проекта', () => {
  it('--name важнее package.json: другое name в файле — конфликт', async () => {
    const lines = await run({ name: 'from-flag', dryRun: true });
    expect(lines[0]).toBe('Каркас single: from-flag');
    await put('package.json', '{ "name": "from-file" }\n');
    const message = await failure({ name: 'from-flag', dryRun: true });
    expect(message).toContain('«name»');
  });

  it('нет --name — name из package.json', async () => {
    await put('package.json', '{ "name": "from-file" }\n');
    const lines = await run({ dryRun: true });
    expect(lines[0]).toBe('Каркас single: from-file');
  });

  it('нет ни того, ни другого — имя каталога', async () => {
    const lines = await run({ profile: 'monorepo', dryRun: true });
    expect(lines[0]).toBe('Каркас monorepo: my-school');
  });

  it('неверное имя — GenError', async () => {
    expect(await failure({ name: 'My School' })).toContain('My School');
  });
});

describe('ProjectInit: dry-run', () => {
  it('план с путями от корня, ничего не записано', async () => {
    const lines = await run({ dryRun: true });
    expect(lines).toContain('Будет создан: src/runners/assembly/app.ts');
    expect(lines).toContain('Будет создан: package.json');
    expect(lines.at(-1)).toContain('dry-run');
    expect((await snapshot()).size).toBe(0);
  });

  it('коллизия видна и в dry-run', async () => {
    await put('.dmg/config.json', '{}\n');
    expect(await failure({ dryRun: true })).toContain('.dmg/config.json');
  });
});

describe('ProjectInit: запись', () => {
  it('пишет план, пути в выводе — от корня', async () => {
    const lines = await run({ name: 'acme' });
    expect(lines[0]).toBe('Каркас single: acme');
    expect(lines).toContain('Создан: src/runners/cli/main.ts');
    expect(JSON.parse(await read('package.json')).name).toBe('acme');
    expect(await read('src/runners/assembly/app.ts')).toContain('class App');
  });

  it('коллизия (.dmg/config.json) — GenError, каталог как до запуска', async () => {
    await put('.dmg/config.json', '{}\n');
    await put('package.json', '{ "name": "acme" }\n');
    const before = await snapshot();
    expect(await failure()).toContain('.dmg/config.json');
    expect(await snapshot()).toEqual(before);
  });
});

describe('ProjectInit: существующий package.json', () => {
  it('после bun add dmg-core — слит, зависимость не дублируется', async () => {
    await put(
      'package.json',
      '{\n  "dependencies": {\n    "dmg-core": "^0.0.9"\n  }\n}\n',
    );
    const lines = await run({ profile: 'monorepo' });
    expect(lines).toContain('Дополнен: package.json');
    expect(lines).not.toContain('Создан: package.json');
    const manifest = JSON.parse(await read('package.json'));
    expect(manifest.name).toBe('my-school');
    expect(manifest.workspaces).toEqual([
      'platform/*',
      'backend/*',
      'runners/*',
    ]);
    expect(manifest.dependencies).toEqual({ 'dmg-core': '^0.0.9' });
    expect(manifest.devDependencies['dmg-core']).toBeUndefined();
    expect(manifest.devDependencies.typescript).toBeDefined();
    expect(manifest.scripts.check).toContain('arch:check');
  });

  it('monorepo, dmg-core не из реестра — overrides с тем же спецификатором', async () => {
    const tarball = 'file:../dmg-core-0.1.0.tgz';
    await put('package.json', text({ dependencies: { 'dmg-core': tarball } }));
    await run({ profile: 'monorepo' });
    const manifest = JSON.parse(await read('package.json'));
    expect(manifest.overrides).toEqual({ 'dmg-core': tarball });
    expect(manifest.dependencies).toEqual({ 'dmg-core': tarball });
  });

  // Абсолютный путь (так пишет `bun add <tarball>`) → путь от корня проекта.
  const ABSOLUTE: [string, () => string, string][] = [
    [
      'tarball вне проекта',
      () => join(work, 'vendor/dmg-core-0.1.0.tgz'),
      '../vendor/dmg-core-0.1.0.tgz',
    ],
    [
      'tarball в проекте',
      () => join(root, 'dmg-core-0.1.0.tgz'),
      './dmg-core-0.1.0.tgz',
    ],
    [
      'file: с абсолютным путём',
      () => `file:${join(work, 'dmg-core-0.1.0.tgz')}`,
      'file:../dmg-core-0.1.0.tgz',
    ],
  ];

  it.each(ABSOLUTE)(
    'monorepo, %s — overrides и зависимость относительно корня',
    async (_, absolute, relative) => {
      await put(
        'package.json',
        text({ devDependencies: { 'dmg-core': absolute() } }),
      );
      await run({ profile: 'monorepo' });
      const manifest = JSON.parse(await read('package.json'));
      expect(manifest.overrides).toEqual({ 'dmg-core': relative });
      expect(manifest.devDependencies['dmg-core']).toBe(relative);
    },
  );

  it.each(ABSOLUTE)(
    'single, %s — зависимость относительно корня, overrides нет',
    async (_, absolute, relative) => {
      await put(
        'package.json',
        text({ dependencies: { 'dmg-core': absolute() } }),
      );
      await run({ profile: 'single' });
      const manifest = JSON.parse(await read('package.json'));
      expect(manifest.dependencies['dmg-core']).toBe(relative);
      expect(manifest.overrides).toBeUndefined();
    },
  );

  it('monorepo, старый абсолютный overrides на тот же tarball — заменён относительным', async () => {
    const absolute = join(work, 'dmg-core-0.1.0.tgz');
    await put(
      'package.json',
      text({
        dependencies: { 'dmg-core': absolute },
        overrides: { 'dmg-core': absolute },
      }),
    );
    await run({ profile: 'monorepo' });
    const manifest = JSON.parse(await read('package.json'));
    expect(manifest.overrides).toEqual({ 'dmg-core': '../dmg-core-0.1.0.tgz' });
    expect(manifest.dependencies['dmg-core']).toBe('../dmg-core-0.1.0.tgz');
  });

  it('monorepo, overrides на другой tarball — конфликт с подсказкой, каталог как до запуска', async () => {
    await put(
      'package.json',
      text({
        dependencies: { 'dmg-core': join(work, 'new/dmg-core-0.2.0.tgz') },
        overrides: { 'dmg-core': join(work, 'old/dmg-core-0.1.0.tgz') },
      }),
    );
    const before = await snapshot();
    const message = await failure({ profile: 'monorepo' });
    expect(message).toContain('«overrides.dmg-core»');
    expect(message).toContain(
      `${join(work, 'old/dmg-core-0.1.0.tgz')} — не тот пакет, что в зависимости`,
    );
    expect(message).toContain(
      'поправь на «../new/dmg-core-0.2.0.tgz» или удали',
    );
    expect(await snapshot()).toEqual(before);
  });

  it('monorepo, dmg-core из реестра — overrides нет', async () => {
    await put('package.json', text({ dependencies: { 'dmg-core': '^0.1.0' } }));
    await run({ profile: 'monorepo' });
    expect(JSON.parse(await read('package.json')).overrides).toBeUndefined();
  });

  it('single, dmg-core не из реестра — overrides нет (пакетов нет)', async () => {
    await put(
      'package.json',
      text({ dependencies: { 'dmg-core': './d.tgz' } }),
    );
    await run({ profile: 'single' });
    expect(JSON.parse(await read('package.json')).overrides).toBeUndefined();
  });

  it('overrides.dmg-core с другим значением — конфликт, каталог как до запуска', async () => {
    await put(
      'package.json',
      text({
        dependencies: { 'dmg-core': './dmg-core-0.1.0.tgz' },
        overrides: { 'dmg-core': '^0.1.0' },
      }),
    );
    const before = await snapshot();
    expect(await failure({ profile: 'monorepo' })).toContain(
      '«overrides.dmg-core»',
    );
    expect(await snapshot()).toEqual(before);
  });

  it('добавлять нечего — файл не по формату biome не переписан', async () => {
    const scaffold = new ProjectScaffold({
      profile: 'single',
      name: 'acme',
      pkg,
    })
      .plan()
      .files.find((f) => f.path === 'package.json');
    const compact = JSON.stringify(JSON.parse(scaffold?.content ?? '{}'));
    await put('package.json', compact);
    for (const dryRun of [true, false]) {
      const lines = await run({ dryRun });
      expect(lines.some((line) => line.includes('package.json'))).toBe(false);
      expect(await read('package.json')).toBe(compact);
    }
  });

  it('dry-run со слиянием — «Будет дополнен», файл не тронут', async () => {
    await put('package.json', '{}\n');
    const lines = await run({ dryRun: true });
    expect(lines).toContain('Будет дополнен: package.json');
    expect(await read('package.json')).toBe('{}\n');
  });

  it('конфликт значения — GenError, каталог как до запуска', async () => {
    await put('package.json', '{ "name": "acme", "type": "commonjs" }\n');
    const before = await snapshot();
    expect(await failure()).toContain('«type»');
    expect(await snapshot()).toEqual(before);
  });
});

describe('ProjectInit: заготовки work/', () => {
  it('нет файлов — индекс работ и индекс архива созданы', async () => {
    const lines = await run({ name: 'acme' });
    expect(lines).toContain('Создан: work/index.md');
    expect(lines).toContain('Создан: work/archive/index.md');
    expect(await read('work/index.md')).toContain('## В работе');
  });

  it('есть индекс работ проекта — не конфликт: байт-в-байт, строка «Есть»; недостающий индекс архива создан', async () => {
    await put('work/index.md', '# Свои работы\n');
    const lines = await run({ name: 'acme' });
    expect(await read('work/index.md')).toBe('# Свои работы\n');
    expect(lines).toContain('Есть: work/index.md — не тронут');
    expect(lines).not.toContain('Создан: work/index.md');
    expect(lines).toContain('Создан: work/archive/index.md');
  });

  it('есть вход документации, файл инструкций и оба индекса — не тронуты, строки «Есть» в порядке каркаса', async () => {
    await put('llms.txt', '# Свой вход\n');
    await put('AGENTS.md', '# Свои правила\n');
    await put('work/index.md', '# Свои работы\n');
    await put('work/archive/index.md', '# Свой архив\n');
    const lines = await run({ name: 'acme' });
    expect(await read('work/archive/index.md')).toBe('# Свой архив\n');
    expect(lines.filter((line) => line.startsWith('Есть: '))).toEqual([
      'Есть: llms.txt — не тронут',
      expect.stringContaining('Есть: AGENTS.md — не тронут'),
      'Есть: work/index.md — не тронут',
      'Есть: work/archive/index.md — не тронут',
    ]);
  });
});

describe('ProjectInit: AGENTS.md', () => {
  const EXISTS =
    'Есть: AGENTS.md — не тронут; впиши первым абзацем строку маршрута на лист входа node_modules/dmg-core/docs/product/entry.md — её форма в разделе «Файл инструкций проекта» листа запуска проекта node_modules/dmg-core/docs/product/processes/launch.md';

  it('есть файл проекта — не конфликт: байт-в-байт, строка «Есть», остальной каркас записан', async () => {
    await put('AGENTS.md', '# Правила проекта\n');
    const lines = await run({ name: 'acme' });
    expect(await read('AGENTS.md')).toBe('# Правила проекта\n');
    expect(lines).toContain(EXISTS);
    expect(lines).not.toContain('Создан: AGENTS.md');
    expect(lines).toContain('Создан: src/runners/cli/main.ts');
  });

  it('dry-run: «Будет создан: AGENTS.md»; есть файл — та же строка «Есть», не «Будет создан»', async () => {
    expect(await run({ dryRun: true })).toContain('Будет создан: AGENTS.md');
    await put('AGENTS.md', '# Правила проекта\n');
    const lines = await run({ dryRun: true });
    expect(lines).toContain(EXISTS);
    expect(lines).not.toContain('Будет создан: AGENTS.md');
    expect(await read('AGENTS.md')).toBe('# Правила проекта\n');
  });

  it('конфиг каркаса — gen, файл приложения и каталог состояния', async () => {
    await run({ name: 'acme' });
    expect(Object.keys(JSON.parse(await read('.dmg/config.json')))).toEqual([
      'gen',
      'graph',
      'docs',
    ]);
  });
});

describe('ProjectInit: листы контура', () => {
  const PRODUCT = 'docs/product/about/product.md';

  it('нет листов — контур создан вместе с кодом', async () => {
    const lines = await run({ name: 'acme' });
    expect(lines).toContain('Создан: llms.txt');
    expect(lines).toContain('Создан: AGENTS.md');
    expect(lines).toContain(`Создан: ${PRODUCT}`);
    expect(await read(PRODUCT)).toStartWith('# Продукт acme\n');
    expect(lines.join('\n')).not.toMatch(/Впиши|По-своему/);
  });

  it('файл, где листы названы, уже есть (CRLF) — байт-в-байт; строки новых листов — «Впиши» в выводе', async () => {
    const COMMON = 'docs/product/people/common.md';
    const text = '# Общий блок\r\n\r\n## Знания проекта\r\n\r\n- Своё.\r\n';
    await put(COMMON, text);
    for (const dryRun of [true, false]) {
      const lines = await run({ name: 'acme', dryRun });
      expect(lines).toContain(`Есть: ${COMMON} — не тронут`);
      expect(lines).toContain(
        `Впиши: ${COMMON}, раздел «Знания проекта»: - [Ценности](../about/values.md) — всегда, до первой шляпы: на чём стоит каждое решение продукта`,
      );
      expect(await read(COMMON)).toBe(text);
    }
  });

  it('раскладка планов своя — листы планов не ставятся, строка «По-своему»; созданное оглавление не ведёт в отсутствующее', async () => {
    await put('docs/roadmap/index.md', '# Планы свои\n');
    const lines = await run({ name: 'acme' });
    expect(lines).toContain(
      'По-своему: раскладка планов своя — docs/roadmap/index.md',
    );
    expect(lines.join('\n')).not.toMatch(/decisions\.md|numbering\.md/);
    expect(await read('docs/roadmap/index.md')).toBe('# Планы свои\n');
    const index = await read('docs/index.md');
    expect(index).toContain('(./roadmap/index.md)');
    expect(index).not.toContain('decisions.md');
  });

  it('лист контура уже есть — не конфликт: байт-в-байт, строка «Есть», остальные листы созданы', async () => {
    await put(PRODUCT, '# Наш продукт\n');
    for (const dryRun of [true, false]) {
      const lines = await run({ name: 'acme', dryRun });
      expect(lines).toContain(`Есть: ${PRODUCT} — не тронут`);
      expect(lines).not.toContain(`Создан: ${PRODUCT}`);
      expect(lines).not.toContain(`Будет создан: ${PRODUCT}`);
      expect(await read(PRODUCT)).toBe('# Наш продукт\n');
    }
    expect(await read('docs/product/about/values.md')).toStartWith(
      '# Ценности acme\n',
    );
  });
});

// Каркас со слоем: поставщики установлены до `init` (`node_modules` проекта
// собирается до первого вызова: промах `Bun.resolveSync` кэшируется на процесс).
describe('ProjectInit: поставщики слоя', () => {
  const COMMON = 'docs/product/people/common.md';
  const UNITS = 'docs/product/about/example-units.md';
  const RULES = 'docs/product/about/example-unit-rules.md';
  const CONFIG = '.dmg/config.json';

  /** Файлы проекта без `node_modules` */
  async function own(): Promise<Map<string, string>> {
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

  /** Поставщик `acme-ui`: лист основы на пути общего блока ядра и лист специалиста слоя */
  async function ui() {
    await mkdir(join(root, 'node_modules'), { recursive: true });
    await symlink(PACKAGE_ROOT, join(root, 'node_modules/dmg-core'));
    await installProvider(root, 'acme-ui', {
      'dmg-core.ts': `export const launch = { sheets: [{
        name: 'ui-specialist', item: 'ui', path: 'docs/product/people/ui.md',
        step: 'Слой UI', part: 'project', required: true, risk: 'ui не знает листов продукта',
        content: '# ui — дополнение {{name}}\\n\\n**Основа:** [ui](../../../node_modules/acme-ui/docs/product/people/ui.md)\\n',
        links: [{ in: 'people-index', line: '- [ui]({{sheet:ui-specialist}}) — рисуешь экран: дополнение проекта' }],
      }] };\n`,
      [COMMON]:
        '# Общий блок — слой UI\n\n**Основа:** `node_modules/dmg-core/docs/product/people/common.md`\n',
      'docs/product/people/ui.md': '# ui\n\n**Назначение:** экран.\n',
    });
  }

  it('листы поставщика созданы вместе с листами ядра, их строки стоят в создаваемых файлах, «Впиши» пусто', async () => {
    await linkExampleProvider(root);
    const lines = await run({ name: 'acme', providers: ['example-provider'] });
    expect(lines).toContain(`Создан: ${UNITS}`);
    expect(lines).toContain(`Создан: ${RULES}`);
    expect(lines.join('\n')).not.toMatch(/Впиши|По-своему/);
    expect(await read(COMMON)).toContain(
      '- [Единицы слоя](../about/example-units.md) — выбираешь, в какой единице делать работу\n',
    );
    expect(await read(UNITS)).toEndWith(
      '## Листы слоя\n\n- [Правила единиц](./example-unit-rules.md) — заводишь новую единицу\n- [Ценности](./values.md) — сверяешь с ними состав единиц\n',
    );
    expect(await read(RULES)).toStartWith('# Правила единиц acme\n');
  });

  it.each(['single', 'monorepo'] as const)(
    '%s: providers в настройке — первой секцией, в порядке флагов',
    async (profile) => {
      await linkExampleProvider(root);
      await installProvider(root, 'acme-ui');
      await run({ profile, providers: ['example-provider', 'acme-ui'] });
      const config = JSON.parse(await read(CONFIG));
      expect(Object.keys(config)).toEqual([
        'providers',
        'gen',
        'graph',
        'docs',
      ]);
      expect(config.providers).toEqual(['example-provider', 'acme-ui']);
    },
  );

  it('«Основа» заготовки ядра — ближайший пакет с листом на том же пути; у остальных — ядро', async () => {
    await ui();
    const lines = await run({ name: 'acme', providers: ['acme-ui'] });
    expect(lines).toContain('Создан: docs/product/people/ui.md');
    expect(await read(COMMON)).toContain(
      '**Основа:** [общий блок](../../../node_modules/acme-ui/docs/product/people/common.md)',
    );
    expect(await read('docs/product/manager.md')).toContain(
      '**Основа:** [менеджер](../../node_modules/dmg-core/docs/product/manager.md)',
    );
    expect(await read('docs/product/people/index.md')).toEndWith(
      '- [ui](./ui.md) — рисуешь экран: дополнение проекта\n',
    );
  });

  it('dry-run — листы поставщика в плане, ничего не записано', async () => {
    await linkExampleProvider(root);
    const lines = await run({ providers: ['example-provider'], dryRun: true });
    expect(lines).toContain(`Будет создан: ${UNITS}`);
    expect((await own()).size).toBe(0);
  });

  it.each([false, true])(
    'поставщик не установлен (dry-run: %p) — отказ со словами о порядке, каталог пуст',
    async (dryRun) => {
      expect(await failure({ providers: ['ghost-ui'], dryRun })).toBe(
        'Поставщик «ghost-ui» не установлен: поставь его до init — bun add ghost-ui',
      );
      expect((await snapshot()).size).toBe(0);
    },
  );

  it('пакет установлен, но не поставщик (нет входа dmg-core) — свой отказ без совета bun add, ничего не записано', async () => {
    await mkdir(join(root, 'node_modules'), { recursive: true });
    await symlink(PACKAGE_ROOT, join(root, 'node_modules/dmg-core'));
    await put(
      'node_modules/acme-lib/package.json',
      '{ "name": "acme-lib", "exports": { ".": "./index.ts" } }\n',
    );
    for (const name of ['acme-lib', 'dmg-core']) {
      expect(await failure({ providers: [name] })).toBe(
        `У пакета «${name}» нет входа ${name}/dmg-core — это не поставщик`,
      );
    }
    expect((await own()).size).toBe(0);
  });

  it('вход поставщика не той формы — отказ поставки, ничего не записано', async () => {
    await installProvider(root, 'acme-ui', {
      'dmg-core.ts': 'export const launch = { sheets: [{ name: "Voice" }] };\n',
    });
    const error = await run({ providers: ['acme-ui'] }).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as Error).message).toStartWith(
      'Ошибка поставки acme-ui: вход acme-ui/dmg-core — launch.sheets[0].name',
    );
    expect((await own()).size).toBe(0);
  });

  it('настройка уже есть — коллизия, как без флага: файл не изменён, ничего не записано', async () => {
    await installProvider(root, 'acme-ui');
    const config = '{ "providers": ["acme-ui"] }\n';
    await put(CONFIG, config);
    const before = await own();
    expect(await failure({ providers: ['acme-ui'] })).toContain(CONFIG);
    expect(await own()).toEqual(before);
    expect(await read(CONFIG)).toBe(config);
  });
});
