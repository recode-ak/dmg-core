import { expect, test } from 'bun:test';
import { parseArgs } from '../cli';
import { GenLayout } from '../layout';
import { planDomainAggregate } from './aggregate';

const layout = new GenLayout(
  { domain: '/d/{m}', backend: '/p/{m}/src', domainImport: '@acme/domain/{m}' },
  '.',
);

const plan = planDomainAggregate(
  parseArgs(['aggregate', 'stream.student'], layout),
);
const file = (path: string) =>
  plan.files.find((f) => f.path === `/d/stream/student/${path}`)?.content ?? '';

test('файлы агрегата по naming.md §2', () => {
  expect(plan.files.map((f) => f.path)).toEqual([
    '/d/stream/student/student.state.ts',
    '/d/stream/student/student.events.ts',
    '/d/stream/student/student.errors.ts',
    '/d/stream/student/student.ar.ts',
    '/d/stream/student/student.policy.ts',
    '/d/stream/student/student.ar.test.ts',
  ]);
});

test('state: схема entity на BaseEntityFields', () => {
  const src = file('student.state.ts');
  expect(src).toContain('export const StudentState = v.object({');
  expect(src).toContain('...BaseEntityFields');
  expect(src).toContain('export type StudentState = v.InferOutput');
});

test('events: группа с FQN-префиксом модуль.агрегат', () => {
  const src = file('student.events.ts');
  expect(src).toContain(
    "export const StudentEvents = EventDef.define('stream.student', {",
  );
  expect(src).toContain('created: {');
  expect(src).toContain('studentId: F.uuid(');
});

test('errors: префикс UPPER_SNAKE, NOT_FOUND', () => {
  const src = file('student.errors.ts');
  expect(src).toContain(
    "export const StudentErrors = ErrorDef.define('STUDENT', {",
  );
  expect(src).toContain('NOT_FOUND: {');
});

test('ar: Def, класс, create/restore', () => {
  const src = file('student.ar.ts');
  expect(src).toContain('export const StudentArDef = AggregateDef.define({');
  expect(src).toContain("name: 'student'");
  expect(src).toContain(
    'export class StudentAr extends Aggregate<typeof StudentArDef>',
  );
  expect(src).toContain('static create(');
  expect(src).toContain('static restore(');
  expect(src).toContain('StudentEvents.created.make(');
});

test('policy: Def и правило', () => {
  const src = file('student.policy.ts');
  expect(src).toContain('export const StudentPolicy = PolicyDef.define({');
  expect(src).toContain('export type StudentCtx');
  expect(src).toContain('canView');
});

test('тест Ar: вход создания — одна константа Create<A>, без литерала state', () => {
  const ar = file('student.ar.test.ts');
  expect(ar).toContain('const createInput: CreateStudent = {\n  uuid: ID,\n};');
  expect(ar).toContain(
    "import { type CreateStudent, StudentAr } from './student.ar';",
  );
  expect(ar).toContain('StudentAr.create(createInput, T0)');
  // Новое поле state не ломает проверку снапшота.
  expect(ar).toContain('expect(ar.snapshot()).toMatchObject({');
});

// Заготовка — один сценарий вида (testing.md §3 «Ar»): create — свои поля и
// событие; поля фреймворка (BaseEntityFields) и правило-заглушку Policy
// заготовка не проверяет.
test('тест Ar: create — статус и событие created, без полей фреймворка', () => {
  const ar = file('student.ar.test.ts');
  expect(ar).toContain("describe('StudentAr.create'");
  expect(ar).toContain("status: 'active'");
  expect(ar).toContain("name: 'stream.student.created'");
  expect(ar).not.toContain('version:');
  expect(ar).not.toContain('createdAt:');
});

test('правки: Def в паспорт модуля и экспорты в index', () => {
  const mod = '/d/stream/stream.module.ts';
  const idx = '/d/stream/index.ts';
  expect(plan.edits).toEqual([
    {
      path: mod,
      marker: '// gen:defs:imports',
      line: "import { StudentArDef } from './student/student.ar';",
    },
    { path: mod, marker: '// gen:defs:aggregates', line: '    StudentArDef,' },
    {
      path: idx,
      marker: '// gen:exports',
      line: "export {\n  type CreateStudent,\n  StudentAr,\n  StudentArDef,\n} from './student/student.ar';",
    },
    {
      path: idx,
      marker: '// gen:exports',
      line: "export { StudentErrors } from './student/student.errors';",
    },
    {
      path: idx,
      marker: '// gen:exports',
      line: "export { StudentEvents } from './student/student.events';",
    },
    {
      path: idx,
      marker: '// gen:exports',
      line: "export { type StudentCtx, StudentPolicy } from './student/student.policy';",
    },
  ]);
});

test('подсказки: created публикует UC создания (MAN-06); новое поле state', () => {
  expect(plan.notes).toEqual([
    'Событие created публикует UC создания (MAN-06): dmg-core gen uc stream.student create',
    'Новое поле state: из входа создания — в CreateStudent (student.ar.ts) и в константу createInput тестов заготовок (student.ar.test.ts, student.json-repo.test.ts), иначе — значение в StudentAr.create; статус нового агрегата задаёт StudentAr.create.',
  ]);
});

test('errors: комментарий — ошибка отказа перехода без payload', () => {
  // NOT_FOUND с payload берут за образец отказа, а tsc причину не называет.
  expect(file('student.errors.ts')).toMatch(
    /\/\/ .*rejects.* без payload \(MAN-12\)/,
  );
});

test('policy: check — в строку, с переносом после => или параметрами в столбик, как у biome', () => {
  const check = (a: string) => {
    const src = planDomainAggregate(
      parseArgs(['aggregate', `stream.${a}`], layout),
    ).files.find((f) => f.path.endsWith('.policy.ts'))?.content;
    const from = src?.indexOf('      check:') ?? 0;
    return src?.slice(from, src.indexOf('\n    }),', from));
  };
  const subject = '_subject: { readonly uuid: string }';
  expect(check('abcdefghij')).toBe(
    `      check: (${subject}, _ctx: AbcdefghijCtx) => true,`,
  );
  expect(check('abcdefghijk')).toBe(
    `      check: (${subject}, _ctx: AbcdefghijkCtx) =>\n        true,`,
  );
  expect(check('abcdefghijklmnopq')).toBe(
    `      check: (\n        ${subject},\n        _ctx: AbcdefghijklmnopqCtx,\n      ) => true,`,
  );
});
