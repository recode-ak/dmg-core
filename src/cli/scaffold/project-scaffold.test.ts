import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyPlan } from '../../gen/apply';
import { GenError } from '../../gen/cli';
import type { GenPlan } from '../../gen/plan';
import { ProjectConfig } from '../../gen/project-config';
import { PackageSource } from '../package-source';
import { ProjectScaffold } from './project-scaffold';

// Каркас проекта `single` — план файлов: состав, конфиги и применение
// существующим `applyPlan` (без перезаписи).

const PACKAGE_ROOT = join(import.meta.dir, '../../..');
const NAME = 'acme';

const SINGLE_FILES = [
  '.gitignore',
  'package.json',
  'tsconfig.json',
  'biome.json',
  '.dmg/config.json',
  'AGENTS.md',
  'work/index.md',
  'work/archive/index.md',
  'scripts/arch-check.ts',
  'scripts/acme.graph.ts',
  'llms.txt',
  'docs/index.md',
  'docs/product/index.md',
  'docs/product/people/index.md',
  'docs/product/people/common.md',
  'docs/product/people/product.md',
  'docs/product/people/user.md',
  'docs/product/manager.md',
  'docs/product/about/product.md',
  'docs/product/about/values.md',
  'docs/product/about/personas/index.md',
  'docs/product/about/personas/traits.md',
  'docs/product/about/founder.md',
  'docs/product/about/tech-stack.md',
  'docs/guides/commands.md',
  'docs/roadmap/index.md',
  'docs/roadmap/debt.md',
  'docs/roadmap/discussion.md',
  'docs/roadmap/deferred.md',
  'docs/decisions.md',
  'docs/guides/numbering.md',
  'src/platform/domain/acme.app.ts',
  'src/platform/kernel/app-user.ts',
  'src/runners/assembly/app.ts',
  'src/runners/assembly/app.types.ts',
  'src/runners/assembly/app-caller-resolver.ts',
  'src/runners/assembly/app.test.ts',
  'src/runners/cli/main.ts',
  'src/runners/cli/main.test.ts',
  'src/runners/cli/runner-cli.ts',
  'src/runners/cli/runner-cli.types.ts',
  'src/runners/cli/runner-cli.test.ts',
  'src/runners/cli/runner-env.ts',
  'src/runners/cli/runner-env.types.ts',
  'src/runners/cli/runner-env.test.ts',
];

/** Текст `AGENTS.md` каркаса: строка маршрута на лист входа и разделы с пометками шага «Файл инструкций» */
const agentsText = (name: string) => `# ${name}

**Первое действие любой сессии — с задачей или с вопросом — прочитать целиком \`node_modules/dmg-core/docs/product/entry.md\`.** До этого не отвечай, не ищи по дереву и ничего не меняй: лист говорит, кто ты, что читать, в какой процесс идти и где лежит ответ на вопрос.

Проект на \`dmg-core\`. Файл — то, что агент знает в любой сессии: язык, данные, запреты, гейт; правь его как обычный текст проекта.

## Язык

> **Заполнить:** на каком языке ответы, документы и комментарии — шаг «Файл инструкций» листа запуска

## Данные

> **Заполнить:** какие данные нельзя потерять и где они лежат; «живых данных пока нет» — тоже ответ — шаг «Файл инструкций» листа запуска

## Запреты

> **Заполнить:** чего агенту нельзя делать без человека — шаг «Файл инструкций» листа запуска

## Гейт

\`bun run check\` — гейт любой правки.
`;

let pkg: PackageSource;
beforeAll(async () => {
  pkg = await PackageSource.load(PACKAGE_ROOT);
});

function plan(root?: string): GenPlan {
  return new ProjectScaffold({
    profile: 'single',
    name: NAME,
    pkg,
    root,
  }).plan();
}

function file(path: string, root?: string): string {
  const found = plan(root).files.find((f) => f.path === path);
  if (found === undefined) throw new Error(`Нет файла в плане: ${path}`);
  return found.content;
}

function json(path: string) {
  return JSON.parse(file(path));
}

describe('ProjectScaffold single: состав плана', () => {
  it('все файлы каркаса, правок нет', () => {
    const res = plan();

    expect(res.files.map((f) => f.path).sort()).toEqual(
      [...SINGLE_FILES].sort(),
    );
    expect(res.edits).toEqual([]);
  });

  it('пути — от переданного root', () => {
    const paths = plan('/work/acme').files.map((f) => f.path);

    expect(paths).toContain('/work/acme/src/runners/assembly/app.ts');
    expect(paths.every((p) => p.startsWith('/work/acme/'))).toBe(true);
  });

  it('имя проекта не по правилам npm — GenError (ошибка ввода CLI)', () => {
    for (const name of ['', 'Acme', 'a b', '../x']) {
      const create = () =>
        new ProjectScaffold({ profile: 'single', name, pkg });
      expect(create).toThrow(GenError);
      expect(create).toThrow(`Имя проекта «${name}» — не имя пакета npm`);
    }
    for (const name of ['acme', '@acme/school', 'my-app']) {
      expect(
        () => new ProjectScaffold({ profile: 'single', name, pkg }),
      ).not.toThrow();
    }
  });

  it('имя без scope не годится в имя приложения — GenError с именем и правилом', () => {
    // `@acme/_x` отсекает уже правило имени пакета npm — тоже отказ.
    expect(
      () => new ProjectScaffold({ profile: 'single', name: '@acme/_x', pkg }),
    ).toThrow(GenError);
    for (const name of ['acme.io', '1school']) {
      const create = () =>
        new ProjectScaffold({ profile: 'single', name, pkg });
      expect(create).toThrow(GenError);
      expect(create).toThrow(`Имя проекта «${name}» не годится`);
      expect(create).toThrow('^[a-z][a-z0-9-]*$');
    }
  });
});

describe('ProjectScaffold single: package.json', () => {
  it('имя, private, type module', () => {
    expect(json('package.json')).toMatchObject({
      name: NAME,
      private: true,
      type: 'module',
    });
  });

  it('version 0.1.0 — по умолчанию, команде graph нужна версия приложения', () => {
    expect(json('package.json').version).toBe('0.1.0');
  });

  it('скрипты: check — шаги параллельно, без остановки на первом красном; документы и снимок состояния — в гейте', () => {
    expect(json('package.json').scripts).toEqual({
      'arch:check': 'bun scripts/arch-check.ts',
      graph: 'dmg-core graph scripts/acme.graph.ts',
      check:
        'bun run --parallel --no-exit-on-error docs:check docs:gen:check lint tslint arch:check test',
      lint: 'biome check .',
      tslint: 'tsc --noEmit',
      test: 'bun test',
      format: 'biome check . --write',
      'docs:check': 'dmg-core docs --check',
      'docs:gen': 'dmg-core docs gen',
      'docs:gen:check': 'dmg-core docs gen --check',
    });
  });

  it('версии зависимостей — из PackageSource', () => {
    const manifest = json('package.json');

    expect(manifest.dependencies).toEqual({
      'dmg-core': `^${pkg.version}`,
      valibot: pkg.peerDependencies.valibot,
      '@valibot/to-json-schema':
        pkg.peerDependencies['@valibot/to-json-schema'],
    });
    expect(manifest.devDependencies).toEqual({
      '@biomejs/biome': pkg.devDependencies['@biomejs/biome'],
      typescript: pkg.devDependencies.typescript,
      '@types/bun': pkg.devDependencies['@types/bun'],
    });
  });
});

describe('ProjectScaffold single: прочие конфиги', () => {
  it('.gitignore — зависимости, каталог данных и .dmg/graph.json (артефакт сборки)', () => {
    expect(file('.gitignore')).toBe('node_modules/\ndata/\n.dmg/graph.json\n');
  });

  it('acme.graph.ts — вход dmg-core graph: GraphApp с AppDef, без поставщиков', () => {
    const src = file('scripts/acme.graph.ts');

    expect(src).toContain("import type { GraphApp } from 'dmg-core/graph';");
    expect(src).toContain(
      "import { AcmeAppDef } from '../src/platform/domain/acme.app';",
    );
    expect(src).toContain(
      'export default { def: AcmeAppDef } satisfies GraphApp;',
    );
    expect(src).toContain('providers');
  });

  it('tsconfig — как у пакета, include src и scripts', () => {
    const tsconfig = json('tsconfig.json');

    expect(tsconfig.include).toEqual(['src', 'scripts']);
    expect(tsconfig.compilerOptions).toMatchObject({
      strict: true,
      noEmit: true,
      moduleResolution: 'bundler',
      verbatimModuleSyntax: true,
      noUncheckedIndexedAccess: true,
    });
  });

  it('.dmg/config.json — все ключи осей gen в порядке полей; файл приложения и каталог состояния заданы; разбирается ProjectConfig', () => {
    const data = json('.dmg/config.json');
    const gen = {
      domain: 'src/platform/domain/{m}',
      backend: 'src/backend/{m}',
      kernel: 'src/platform/kernel',
      assembly: 'src/runners/assembly',
      appDef: 'src/platform/domain/acme.app.ts',
    };

    expect(data).toEqual({
      gen,
      graph: { app: 'scripts/acme.graph.ts' },
      docs: { generated: ['docs/state/'] },
    });
    expect(Object.keys(data.gen)).toEqual(Object.keys(gen));
    expect(ProjectConfig.parse(data).gen).toEqual(gen);
    expect(file('.dmg/config.json')).toContain('"generated": ["docs/state/"]');
  });

  it('AGENTS.md — строка маршрута на лист входа и разделы «Язык», «Данные», «Запреты» с пометками; имя проекта подставлено', () => {
    expect(file('AGENTS.md')).toBe(agentsText(NAME));
  });

  it('листы контура — из каталога ядра: имя проекта, код серий, основа dmg-core', () => {
    expect(file('docs/product/about/product.md')).toStartWith(
      '# Продукт acme\n',
    );
    expect(file('docs/roadmap/debt.md')).toContain('**Серия:** `AC-DEBT-<n>`');
    expect(file('docs/product/index.md')).toContain(
      '**Основа:** [процесс dmg-core](../../node_modules/dmg-core/docs/product/index.md)',
    );
  });

  it('оглавления и дополнения каркаса называют листы контура: строки листов встали под свои разделы', () => {
    expect(file('llms.txt')).toEndWith(
      '- [Документация](docs/index.md): разбираешься, как задумано и устроено приложение, что в планах и как принято в проекте\n- [Процесс](docs/product/index.md): ведёшь работу или надеваешь шляпу — дополнения проекта к основе пакета\n',
    );
    expect(file('docs/product/manager.md')).toEndWith(
      '## Знания проекта\n\n- [Команды и гейт](../guides/commands.md) — запускаешь проверку или готовишь свежую копию\n- [Нумерация](../guides/numbering.md) — заводишь запись реестра или карту треков: серии и следующий номер\n',
    );
    expect(file('docs/index.md')).toContain(
      '\n## Гайды\n\n- [Команды и гейт](./guides/commands.md) — ',
    );
  });

  it('work/index.md — разрешение «нет» и живые разделы с именами, которые сверяет DOC-12', () => {
    const index = file('work/index.md');
    expect(index).toStartWith('# Работы\n');
    expect(index).toContain('`node_modules/dmg-core/docs/product/works.md`');
    expect(index).toContain('\n**Разрешение:** нет\n');
    expect(index).toContain('\n## В работе\n\nПусто.\n');
    expect(index).toContain('\n## Ждёт выпуска\n\nПусто.\n');
    expect(index).toContain('[архив работ](./archive/index.md)');
  });

  it('work/archive/index.md — шапка таблицы без строк', () => {
    expect(file('work/archive/index.md')).toEndWith(
      '| Работа | Что это | Итог |\n|---|---|---|\n',
    );
  });

  it('скрытые каталоги корня плана — только .dmg', () => {
    const dirs = new Set(
      plan()
        .files.filter((f) => f.path.includes('/'))
        .map((f) => f.path.split('/')[0])
        .filter((top) => top?.startsWith('.')),
    );
    expect([...dirs]).toEqual(['.dmg']);
  });

  it('arch-check.ts — каталоги слоёв из GenLayout.dirs(), проект и раннер', () => {
    const src = file('scripts/arch-check.ts');

    expect(src).toContain("import { GenLayout } from 'dmg-core/gen'");
    expect(src).toContain('await GenLayout.read(');
    expect(src).toContain("import AcmeGraph from './acme.graph';");
    expect(src).toContain('...AcmeGraph,');
    expect(src).toContain("entry: 'contract',");
    expect(src).toContain('project: root,');
    expect(src).toContain('layout: layout.dirs(),');
    expect(src).toContain('layers: layout.layerDirs(),');
    expect(src).toContain("runners: [join(root, 'src/runners/cli')]");
    expect(src).toContain("graphEntry: join(root, 'scripts/acme.graph.ts'),");
    expect(src).not.toContain('layout.module');
    expect(src).not.toContain('root: join(');
    expect(src).not.toContain("'src/runners/assembly'");
    expect(src).not.toContain('def:');
    expect(src).not.toContain('AcmeAppDef');
    expect(src).not.toContain("ArchApp['modules']");
    expect(src).not.toContain('gen:');
    expect(src).not.toContain('name:');
    expect(src).toContain('reportArchCheck(');
    expect(src).toContain("strict: process.argv.includes('--strict')");
  });

  it('acme.app.ts — AppDef с маркерами подключения модулей и TODO в текстах', () => {
    const src = file('src/platform/domain/acme.app.ts');

    expect(src).toContain(
      "import { AppDef } from 'dmg-core';\n// gen:imports\n",
    );
    expect(src).toContain('export const AcmeAppDef = AppDef.define({');
    expect(src).toContain("name: 'acme'");
    expect(src).toContain("label: 'TODO: название приложения'");
    expect(src).toContain("description: 'TODO: что делает приложение'");
    expect(src).toContain('modules: [\n    // gen:modules\n  ]');
  });

  it('app.ts — маркеры подключения модулей для gen module/aggregate', () => {
    const src = file('src/runners/assembly/app.ts');

    expect(src).toContain("from './app-caller-resolver';\n// gen:imports\n");
    expect(src).toContain(
      'const modules: ModuleFactory<AppUser>[] = [\n      // gen:modules\n    ];',
    );
  });

  it('сборка импортирует AppUser из kernel, раннер — App из сборки', () => {
    expect(file('src/runners/assembly/app.ts')).toContain(
      "import type { AppUser } from '../../platform/kernel/app-user';",
    );
    expect(file('src/runners/cli/main.ts')).toContain("from '../assembly/app'");
  });

  it('biome.json — каталог данных вне проверки: запуск раннера не ломает check', () => {
    expect(json('biome.json').files).toEqual({
      ignoreUnknown: true,
      includes: ['**', '!!data'],
    });
  });

  it('biome.json — схема версии biome пакета', () => {
    expect(json('biome.json').$schema).toBe(
      `https://biomejs.dev/schemas/${pkg.devDependencies['@biomejs/biome']}/schema.json`,
    );
  });
});

describe('ProjectScaffold single: применение', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'scaffold-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('план записывается во временный каталог целиком', () => {
    const res = applyPlan(plan(dir), { write: true });

    expect(res.written).toHaveLength(SINGLE_FILES.length);
    for (const path of SINGLE_FILES) {
      expect(existsSync(join(dir, path))).toBe(true);
    }
  });

  it('без write план ничего не пишет', () => {
    applyPlan(plan(dir), { write: false });

    expect(readdirSync(dir)).toEqual([]);
  });

  it('повтор — ошибка коллизии, ничего не записано', () => {
    applyPlan(plan(dir), { write: true });
    rmSync(join(dir, 'src/runners/cli'), { recursive: true });

    expect(() => applyPlan(plan(dir), { write: true })).toThrow(GenError);
    expect(existsSync(join(dir, 'src/runners/cli'))).toBe(false);
  });
});
