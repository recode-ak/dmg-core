import { expect, test } from 'bun:test';
import { parseArgs } from '../cli';
import { GenLayout } from '../layout';
import { planDomainModule } from './module';

const layout = new GenLayout(
  { domain: '/d/{m}', backend: '/p/{m}/src', domainImport: '@acme/domain/{m}' },
  '.',
);

const plan = planDomainModule(parseArgs(['module', 'stream'], layout));
const file = (path: string) =>
  plan.files.find((f) => f.path === `/d/stream/${path}`)?.content ?? '';

// Теста паспорта нет: декларацию держат тип, arch:check и снимок (D-126).
test('паспорт, контракт и публичный API — по naming.md §2; фасада и теста нет (D-42)', () => {
  expect(plan.files.map((f) => f.path)).toEqual([
    '/d/stream/stream.module.ts',
    '/d/stream/contract.ts',
    '/d/stream/index.ts',
  ]);
  expect(plan.edits).toEqual([]);
  for (const f of plan.files) expect(f.content).not.toContain('acade');
});

test('паспорт: ModuleDef с маркерами для Def', () => {
  const src = file('stream.module.ts');
  expect(src).toContain("import { ModuleDef } from 'dmg-core';");
  expect(src).toContain('export const StreamModuleDef = ModuleDef.define({');
  expect(src).toContain("name: 'stream'");
  for (const m of [
    'imports',
    'dependsOn',
    'aggregates',
    'useCases',
    'reactions',
    'jobs',
  ]) {
    expect(src).toContain(`// gen:defs:${m}`);
  }
});

test('контракт: только паспорт с «кто и зачем»; остальное — осознанно руками (D-45)', () => {
  const src = file('contract.ts');
  expect(src).toContain("export { StreamModuleDef } from './stream.module';");
  expect(src).toContain('Кто:');
  expect(src).not.toContain('gen:');
});

test('index: контракт целиком, маркер для остального', () => {
  const src = file('index.ts');
  expect(src).toContain("export * from './contract';");
  expect(src).not.toContain("from './stream.module'");
  expect(src).toContain('// gen:exports');
});

test('TODO только там, где автор заполняет текст', () => {
  expect(file('stream.module.ts')).toContain('label: ');
  const todo = (s: string) => s.split('\n').filter((l) => l.includes('TODO'));
  expect(todo(file('stream.module.ts'))).toHaveLength(2);
});
