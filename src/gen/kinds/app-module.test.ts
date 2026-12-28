import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { parseArgs } from '../cli';
import { GenLayout } from '../layout';
import { planAppModule } from './app-module';

const root = '/p';
const plan = (
  gen: {
    domainImport?: string;
    package?: string;
    assembly?: string;
    appDef?: string;
  } = {
    domainImport: '@acme/domain/{m}',
  },
) =>
  planAppModule(
    parseArgs(
      ['module', 'stream'],
      new GenLayout({ domain: '/d/{m}', backend: '/p/{m}/src', ...gen }, '.'),
    ),
  );
const content = (p: ReturnType<typeof plan>, rel: string) =>
  p.files.find((f) => f.path === join(root, 'stream', rel))?.content ?? '';

// Smoke модуля (D-127) пишется, когда есть команда и репозиторий; у пустой
// карты сценария нет — теста-заготовки нет.
test('исходники модуля и вход пакета реализации (пакет — module-package), без теста', () => {
  expect(plan().files.map((f) => f.path.slice(root.length + 1))).toEqual([
    'stream/src/stream.module.ts',
    'stream/src/index.ts',
  ]);
});

test('index.ts — вход для корня сборки (D-52): фабрика, Deps и маркер', () => {
  expect(content(plan(), 'src/index.ts')).toBe(
    `// Вход пакета реализации stream для корня сборки (ARC-07, D-52): фабрика
// модуля и репозитории. UC, ER и Job снаружи не видны.
export { createStreamModule, type StreamDeps } from './stream.module';
// gen:exports
`,
  );
});

test('index.ts — имена в порядке biome и у модуля раньше `create` по алфавиту', () => {
  const p = planAppModule(
    parseArgs(
      ['module', 'course'],
      new GenLayout({ domain: '/d/{m}', backend: '/p/{m}/src' }, '.'),
    ),
  );
  const index = p.files.find((f) => f.path.endsWith('index.ts'))?.content;
  expect(index).toContain(
    "export { type CourseDeps, createCourseModule } from './course.module';",
  );
});

test('index.ts — `customer`: заглавная раньше строчной уже на первом различии', () => {
  const p = planAppModule(
    parseArgs(
      ['module', 'customer'],
      new GenLayout({ domain: '/d/{m}', backend: '/p/{m}/src' }, '.'),
    ),
  );
  const index = p.files.find((f) => f.path.endsWith('index.ts'))?.content;
  expect(index).toContain(
    "export { type CustomerDeps, createCustomerModule } from './customer.module';",
  );
});

const MONO = {
  domainImport: '@acme/domain/{m}',
  package: '@acme/{m}',
  assembly: 'app/src',
  appDef: '/d/acme.app.ts',
};

test('подключение к app.ts: импорты Def и фабрики, элемент с маркером репозиториев', () => {
  const edits = plan(MONO).edits.filter((e) => e.path === 'app/src/app.ts');
  expect(edits).toEqual([
    {
      path: 'app/src/app.ts',
      marker: '// gen:imports',
      line: "import { StreamModuleDef } from '@acme/domain/stream/contract';",
    },
    {
      path: 'app/src/app.ts',
      marker: '// gen:imports',
      line: "import { createStreamModule } from '@acme/stream';",
    },
    {
      path: 'app/src/app.ts',
      marker: '// gen:modules',
      line: [
        '      {',
        '        def: StreamModuleDef,',
        '        create: (deps) =>',
        '          createStreamModule({',
        '            ...deps,',
        '            // gen:repos:stream',
        '          }),',
        '      },',
      ].join('\n'),
    },
  ]);
});

test('подключение к AppDef: относительный импорт Def и элемент состава', () => {
  const edits = plan(MONO).edits.filter((e) => e.path === '/d/acme.app.ts');
  expect(edits).toEqual([
    {
      path: '/d/acme.app.ts',
      marker: '// gen:imports',
      line: "import { StreamModuleDef } from './stream/contract';",
    },
    {
      path: '/d/acme.app.ts',
      marker: '// gen:modules',
      line: '    StreamModuleDef,',
    },
  ]);
});

test('с gen.package — зависимость пакета корня сборки и напоминание bun install', () => {
  const p = plan(MONO);
  expect(p.dependencies).toEqual([
    {
      path: 'app/package.json',
      name: '@acme/stream',
      version: 'workspace:*',
    },
  ]);
  expect(p.notes).toEqual([
    'Затем bun install — чтобы пакет модуля появился в node_modules.',
  ]);
});

test('без gen.package (single): относительные импорты, зависимостей нет', () => {
  const p = planAppModule(
    parseArgs(
      ['module', 'stream'],
      new GenLayout(
        { ...GenLayout.defaults, appDef: 'src/platform/domain/acme.app.ts' },
        '/r',
      ),
    ),
  );
  expect(p.dependencies ?? []).toEqual([]);
  expect(p.notes ?? []).toEqual([]);
  expect(p.edits.filter((e) => e.marker === '// gen:imports')).toEqual([
    {
      path: '/r/src/runners/assembly/app.ts',
      marker: '// gen:imports',
      line: "import { StreamModuleDef } from '../../platform/domain/stream/contract';",
    },
    {
      path: '/r/src/runners/assembly/app.ts',
      marker: '// gen:imports',
      line: "import { createStreamModule } from '../../backend/stream';",
    },
    {
      path: '/r/src/platform/domain/acme.app.ts',
      marker: '// gen:imports',
      line: "import { StreamModuleDef } from './stream/contract';",
    },
  ]);
});

test('длинные имена: импорт с одним именем biome не переносит — одна строка', () => {
  const p = planAppModule(
    parseArgs(
      ['module', 'notification-settings'],
      new GenLayout(
        {
          domain: 'domain/src/{m}',
          backend: 'modules/{m}/src',
          domainImport: '@acme/domain/{m}',
          package: '@acme/{m}',
          assembly: 'app/src',
        },
        '/r',
      ),
    ),
  );
  const imports = p.edits
    .filter((e) => e.path === '/r/app/src/app.ts')
    .filter((e) => e.marker === '// gen:imports')
    .map((e) => e.line);
  expect(imports).toEqual([
    "import { NotificationSettingsModuleDef } from '@acme/domain/notification-settings/contract';",
    "import { createNotificationSettingsModule } from '@acme/notification-settings';",
  ]);
});

test('без domainImport — относительный импорт домена', () => {
  expect(content(plan({}), 'src/stream.module.ts')).toContain(
    "import { StreamModuleDef } from '../../../d/stream';",
  );
});

test('module: карта Def → класс с маркерами и фабрика', () => {
  const src = content(plan(), 'src/stream.module.ts');
  expect(src).toContain(
    "import { StreamModuleDef } from '@acme/domain/stream';",
  );
  expect(src).toContain('export type StreamDeps = ModuleDeps & {');
  expect(src).toContain('// gen:deps');
  expect(src).toContain('export const streamMap = {');
  for (const m of ['imports', 'useCases', 'reactions', 'jobs']) {
    expect(src).toContain(`// gen:defs:${m}`);
  }
  expect(src).not.toContain('acade');
  expect(src).toContain(
    'satisfies ModuleMap<typeof StreamModuleDef, StreamDeps, Identified>',
  );
  expect(src).toContain('export function createStreamModule(deps: StreamDeps)');
});
