import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from '../cli';
import { GenLayout } from '../layout';
import { planOperation } from './operation';

const layout = new GenLayout(
  { domain: '/d/{m}', backend: '/p/{m}/src', domainImport: '@acme/domain/{m}' },
  '.',
);

const plan = (kind: 'uc' | 'er' | 'job', name: string) =>
  planOperation(parseArgs([kind, 'stream.student', name], layout));
const content = (p: ReturnType<typeof plan>, path: string) =>
  p.files.find((f) => f.path === path)?.content ?? '';

// Тест контракта не генерируется: Def держат тип, arch:check и снимок (D-126).
test('uc: пара контракт ↔ реализация с одинаковым относительным путём, тест реализации; нет фейка порта — он тоже', () => {
  const p = plan('uc', 'complete-student');
  expect(p.files.map((f) => f.path)).toEqual([
    '/d/stream/student/uc/complete-student.uc.ts',
    '/p/stream/src/student/uc/complete-student.uc.ts',
    '/p/stream/src/student/uc/complete-student.uc.test.ts',
    '/p/stream/src/student/student.repo.fake.ts',
  ]);
  expect(content(p, '/p/stream/src/student/student.repo.fake.ts')).toContain(
    'export class StudentRepoFake',
  );
  expect(p.notes).toContainEqual(FAKE_NOTE);
});

test('uc: фейк порта уже есть — не создаётся заново, подсказки нет', () => {
  const root = mkdtempSync(join(tmpdir(), 'gen-op-'));
  try {
    mkdirSync(join(root, 'stream/src/student'), { recursive: true });
    writeFileSync(join(root, 'stream/src/student/student.repo.fake.ts'), '');
    const withFake = new GenLayout(
      { domain: '/d/{m}', backend: `${root}/{m}/src` },
      '.',
    );
    const p = planOperation(
      parseArgs(['uc', 'stream.student', 'complete-student'], withFake),
    );
    expect(p.files.map((f) => f.path)).not.toContain(
      join(root, 'stream/src/student/student.repo.fake.ts'),
    );
    expect(p.notes).not.toContainEqual(FAKE_NOTE);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// У заготовки ER и Job нет своего сценария (react и run — TODO): теста нет.
test('er и job: только пара контракт ↔ реализация — без фейка порта и тестов', () => {
  for (const kind of ['er', 'job'] as const) {
    expect(plan(kind, 'fulfill-wish').files.map((f) => f.path)).toEqual([
      `/d/stream/student/${kind}/fulfill-wish.${kind}.ts`,
      `/p/stream/src/student/${kind}/fulfill-wish.${kind}.ts`,
    ]);
  }
});

test('uc: контракт — UseCaseDef на агрегат', () => {
  const src = content(
    plan('uc', 'complete-student'),
    '/d/stream/student/uc/complete-student.uc.ts',
  );
  expect(src).toContain(
    'export const CompleteStudentUcDef = UseCaseDef.define({',
  );
  expect(src).toContain("name: 'completeStudent'");
  expect(src).toContain("import { StudentArDef } from '../student.ar';");
  expect(src).toContain('aggregate: StudentArDef');
  expect(src).toContain('policy: allowAll');
});

test('uc: реализация — класс XxxUc от UseCaseFromDef', () => {
  const src = content(
    plan('uc', 'complete-student'),
    '/p/stream/src/student/uc/complete-student.uc.ts',
  );
  expect(src).toContain(
    "import {\n  CompleteStudentUcDef,\n  type StreamModuleDef,\n  type StudentAr,\n  StudentErrors,\n} from '@acme/domain/stream';",
  );
  expect(src).toContain(
    "import type { StreamDeps } from '../../stream.module';",
  );
  expect(src).toContain(
    'export class CompleteStudentUc extends UseCaseFromDef<',
  );
  // Модуль передаёт себя (D-43): наследник проксирует его в super.
  expect(src).toContain(
    'constructor(deps: StreamDeps, module: typeof StreamModuleDef)',
  );
  expect(src).toContain('super(CompleteStudentUcDef, deps, module)');
});

test('uc: тест реализации — модуль, пустые фасады и репозиторий в резолвере', () => {
  const src = content(
    plan('uc', 'complete-student'),
    '/p/stream/src/student/uc/complete-student.uc.test.ts',
  );
  expect(src).toContain(
    "import {\n  type CompleteStudentUcDef,\n  StreamModuleDef,\n} from '@acme/domain/stream';",
  );
  expect(src).toContain('facades: new ModuleFacades()');
  expect(src).toContain('new CompleteStudentUc(deps, StreamModuleDef)');
});

test('uc: правки домена (module, index) и пакета реализации', () => {
  const edits = plan('uc', 'complete-student').edits;
  expect(edits).toEqual([
    {
      path: '/d/stream/stream.module.ts',
      marker: '// gen:defs:imports',
      line: "import { CompleteStudentUcDef } from './student/uc/complete-student.uc';",
    },
    {
      path: '/d/stream/stream.module.ts',
      marker: '// gen:defs:useCases',
      line: '    CompleteStudentUcDef,',
    },
    {
      path: '/d/stream/index.ts',
      marker: '// gen:exports',
      line: "export { CompleteStudentUcDef } from './student/uc/complete-student.uc';",
    },
    {
      path: '/p/stream/src/stream.module.ts',
      marker: '// gen:defs:imports',
      line: "import { CompleteStudentUc } from './student/uc/complete-student.uc';",
    },
    {
      path: '/p/stream/src/stream.module.ts',
      marker: '// gen:defs:useCases',
      line: '    completeStudent: CompleteStudentUc,',
    },
  ]);
});

test('er: контракт EventReactionDef на событие агрегата, реализация ReactionFromDef', () => {
  const p = plan('er', 'fulfill-wish');
  const def = content(p, '/d/stream/student/er/fulfill-wish.er.ts');
  expect(def).toContain(
    'export const FulfillWishErDef = EventReactionDef.define({',
  );
  expect(def).toContain('on: [StudentEvents.created]');
  expect(def).toContain('touches: [StudentArDef]');
  const impl = content(p, '/p/stream/src/student/er/fulfill-wish.er.ts');
  expect(impl).toContain('export class FulfillWishEr extends ReactionFromDef<');
  expect(p.edits.map((e) => e.marker)).toContain('// gen:defs:reactions');
});

test('job: контракт JobDef со scans, константа экспортируется, реализация JobFromDef', () => {
  const p = plan('job', 'inactivity-sweep');
  const def = content(p, '/d/stream/student/job/inactivity-sweep.job.ts');
  expect(def).toContain('export const INACTIVITY_SWEEP_HOUR = 3;');
  expect(def).toContain('export const InactivitySweepJobDef = JobDef.define({');
  expect(def).toContain('scans: [StudentArDef]');
  const impl = content(p, '/p/stream/src/student/job/inactivity-sweep.job.ts');
  expect(impl).toContain('export class InactivitySweepJob extends JobFromDef<');
  expect(p.edits.map((e) => e.marker)).toContain('// gen:defs:jobs');
  expect(p.edits).toContainEqual({
    path: '/p/stream/src/stream.module.ts',
    marker: '// gen:defs:jobs',
    line: '    inactivitySweep: InactivitySweepJob,',
  });
});

test('job --schedule: вид расписания выбором, умолчание — dailyAt', () => {
  const def = (...flags: string[]) =>
    content(
      planOperation(
        parseArgs(['job', 'stream.student', 'sync', ...flags], layout),
      ),
      '/d/stream/student/job/sync.job.ts',
    );
  expect(def()).toContain(
    "schedule: { kind: 'dailyAt', hour: SYNC_HOUR, minute: 0 },",
  );
  expect(def('--schedule', 'dailyAt')).toBe(def());

  const interval = def('--schedule', 'interval');
  expect(interval).toContain(
    'export const SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;',
  );
  expect(interval).toContain("kind: 'interval',");
  expect(interval).toContain('intervalMs: SYNC_INTERVAL_MS,');
  expect(interval).toContain('runAtStart: true');
  expect(interval).not.toContain('SYNC_HOUR');

  expect(def('--schedule', 'weeklyAt')).toContain(
    "schedule: { kind: 'weeklyAt', weekday: 1, hour: SYNC_HOUR, minute: 0 },",
  );
  expect(def('--schedule', 'monthlyAt')).toContain(
    "schedule: { kind: 'monthlyAt', day: 1, hour: SYNC_HOUR, minute: 0 },",
  );
});

test('job --schedule interval: длинное имя — константа с переносом, как biome', () => {
  const name = 'synchronize-organizer-tasks-daily';
  const p = planOperation(
    parseArgs(
      ['job', 'stream.student', name, '--schedule', 'interval'],
      layout,
    ),
  );
  expect(content(p, `/d/stream/student/job/${name}.job.ts`)).toContain(
    'export const SYNCHRONIZE_ORGANIZER_TASKS_DAILY_INTERVAL_MS =\n  24 * 60 * 60 * 1000;',
  );
});

test('uc create: заявляет created — событие агрегата не висит без издателя (MAN-06)', () => {
  for (const name of ['create', 'create-student']) {
    const src = content(plan('uc', name), `/d/stream/student/uc/${name}.uc.ts`);
    expect(src).toContain("import { StudentEvents } from '../student.events';");
    expect(src).toContain('emits: [StudentEvents.created]');
    expect(src).toContain(
      'output: v.object({ studentId: StudentState.entries.uuid })',
    );
  }
});

test('uc create: реализация создаёт агрегат и регистрирует его в UoW', () => {
  const src = content(
    plan('uc', 'create-student'),
    '/p/stream/src/student/uc/create-student.uc.ts',
  );
  expect(src).toContain('StudentAr.create({ uuid: crypto.randomUUID() }');
  expect(src).toContain(
    'uow.register(created.value, this.resolve.studentRepo);',
  );
  expect(src).toContain('return ok({ studentId: created.value.uuid });');
  expect(src).toContain(
    'type Input = ParsedInputOf<typeof CreateStudentUcDef>;',
  );
  expect(src).toContain('_input: Input,');
  expect(src).toContain('uow: UnitOfWork,');
  expect(src).toContain('_caller: Caller<Identified>,');
});

test('uc create: тест реализации — фейк порта, без временного каталога', () => {
  const src = content(
    plan('uc', 'create-student'),
    '/p/stream/src/student/uc/create-student.uc.test.ts',
  );
  expect(src).toContain(
    "import { StudentRepoFake } from '../student.repo.fake';",
  );
  expect(src).toContain(
    "import { beforeEach, describe, expect, it } from 'bun:test';",
  );
  expect(src).toContain('repo = new StudentRepoFake();');
  expect(src).toContain('studentRepo: repo,');
  expect(src).toContain('expect(repo.saved).toHaveLength(1);');
  expect(src).toContain('expect(repo.restored(out.studentId)).toBeDefined();');
  for (const gone of [
    'JsonRepo',
    'mkdtempSync',
    'tmpdir',
    'rmSync',
    'afterEach',
  ]) {
    expect(src).not.toContain(gone);
  }
  expect(src).not.toContain('TODO');
});

test('uc create: вход теста — одна типизированная константа по контракту', () => {
  const src = content(
    plan('uc', 'create-student'),
    '/p/stream/src/student/uc/create-student.uc.test.ts',
  );
  expect(src).toContain(
    'const input: InputOf<typeof CreateStudentUcDef> = {};',
  );
  expect(src).toContain('await uc.handle(input, user, trace)');
  expect(src).toContain("import { type InputOf, UserCaller } from 'dmg-core';");
});

test('uc не create: emits пуст с TODO про событие, загрузка агрегата по id', () => {
  const p = plan('uc', 'complete-student');
  const def = content(p, '/d/stream/student/uc/complete-student.uc.ts');
  expect(def).toContain('emits: [],');
  expect(def).toContain('MAN-06');
  expect(def).not.toContain('StudentEvents');
  expect(def).toContain(
    'input: v.object({ studentId: StudentState.entries.uuid })',
  );
  expect(def).toContain('errors: [StudentErrors.NOT_FOUND]');
  const impl = content(p, '/p/stream/src/student/uc/complete-student.uc.ts');
  expect(impl).toContain('type Loaded = { readonly student: StudentAr };');
  expect(impl).toContain(
    'const student = await this.resolve.studentRepo.findById(studentId);',
  );
  expect(impl).toContain('StudentErrors.NOT_FOUND.err({ studentId })');
  expect(impl).toContain('{ student }: Loaded,');
  expect(impl).toContain('uow.register(student, this.resolve.studentRepo);');
});

// Один сценарий — собственная ошибка `load` (testing.md §3 «UC»); успех
// пишется вместе с операцией домена, которой в заготовке нет (TODO).
test('uc не create: тест реализации — один сценарий, код NOT_FOUND и ничего не записано', () => {
  const src = content(
    plan('uc', 'complete-student'),
    '/p/stream/src/student/uc/complete-student.uc.test.ts',
  );
  expect(src).toContain(
    "import { StudentRepoFake } from '../student.repo.fake';",
  );
  expect(src.match(/\bit\(/g)).toHaveLength(1);
  expect(src).toContain("expectErr(res, 'STUDENT_NOT_FOUND')");
  expect(src).toContain('expect(repo.saved).toEqual([]);');
  for (const gone of [
    'JsonRepo',
    'mkdtempSync',
    'tmpdir',
    'rmSync',
    'afterEach',
  ]) {
    expect(src).not.toContain(gone);
  }
  expect(src).not.toContain('TODO');
});

test('uc не create: вход теста — одна типизированная константа по контракту', () => {
  const src = content(
    plan('uc', 'complete-student'),
    '/p/stream/src/student/uc/complete-student.uc.test.ts',
  );
  expect(src).toContain(
    'const input: InputOf<typeof CompleteStudentUcDef> = { studentId: ID };',
  );
  expect(src).not.toContain('createInput');
});

test('uc: callers — пользователь, с подсказкой про --user раннера каркаса', () => {
  const src = content(
    plan('uc', 'complete-student'),
    '/d/stream/student/uc/complete-student.uc.ts',
  );
  expect(src).toContain("callers: ['user'],");
  expect(src).toContain('--user <uuid>');
  expect(src).toContain("'guest'");
  expect(src).toContain('project.md §7');
});

test('er и job: пустой emits с подсказкой про MAN-06', () => {
  for (const [kind, path] of [
    ['er', '/d/stream/student/er/fulfill-wish.er.ts'],
    ['job', '/d/stream/student/job/fulfill-wish.job.ts'],
  ] as const) {
    const src = content(plan(kind, 'fulfill-wish'), path);
    expect(src).toContain('emits: [],');
    expect(src).toContain('MAN-06');
  }
});

const FAKE_NOTE =
  "Фейк порта для тестов UC создан: student/student.repo.fake.ts; выборка порта (find*) — сценарий в queries теста json-repo и this.where в фейке, без сценария на фейке (on: 'real') — this.unanswered (D-128)";

const template = (as: string, about: string) =>
  `Заготовка: ${as} — ${about}; другая — --as ${['create', 'update', 'get', 'list'].filter((t) => t !== as).join('|')}`;
const CREATE_TEMPLATE = template('create', 'команда, создаёт агрегат');
const UPDATE_TEMPLATE = template(
  'update',
  'команда над существующим агрегатом',
);
const contractNote = (file: string, def: string) =>
  `Зовут извне модуля — экран, транспорт, другой модуль (D-45) — добавь в /d/stream/contract.ts и поставь по порядку (bun run format): export { ${def} } from './student/uc/${file}.uc';`;

const NOTE =
  'Событие created публикует UC создания (MAN-06): dmg-core gen uc stream.student create';

test('uc — адрес вызова раннером: call <модуль>.<имя UC>', () => {
  expect(plan('uc', 'create-student').notes).toEqual([
    CREATE_TEMPLATE,
    'Вызов: call stream.createStudent',
    contractNote('create-student', 'CreateStudentUcDef'),
    FAKE_NOTE,
  ]);
  expect(plan('er', 'fulfill-wish').notes).not.toContainEqual(
    expect.stringContaining('Вызов:'),
  );
});

test('MAN-06: без UC создания в каталоге — подсказка у uc не-create и er', () => {
  expect(plan('uc', 'complete-student').notes).toEqual([
    UPDATE_TEMPLATE,
    NOTE,
    'Вызов: call stream.completeStudent',
    contractNote('complete-student', 'CompleteStudentUcDef'),
    FAKE_NOTE,
  ]);
  expect(plan('er', 'fulfill-wish').notes).toEqual([NOTE]);
  expect(plan('job', 'inactivity-sweep').notes).toEqual([]);
});

test('MAN-06: UC создания уже есть — подсказки нет', () => {
  const root = mkdtempSync(join(tmpdir(), 'gen-op-'));
  try {
    mkdirSync(join(root, 'stream/student/uc'), { recursive: true });
    writeFileSync(join(root, 'stream/student/uc/create-student.uc.ts'), '');
    const withCreate = new GenLayout(
      { domain: `${root}/{m}`, backend: '/p/{m}/src' },
      '.',
    );
    const notes = planOperation(
      parseArgs(['uc', 'stream.student', 'complete-student'], withCreate),
    ).notes;
    expect(notes).not.toContainEqual(NOTE);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('MAN-06: издатель created под другим именем (--as create) гасит подсказку', () => {
  const root = mkdtempSync(join(tmpdir(), 'gen-op-'));
  try {
    mkdirSync(join(root, 'stream/student/uc'), { recursive: true });
    writeFileSync(
      join(root, 'stream/student/uc/enroll.uc.ts'),
      'emits: [StudentEvents.created],',
    );
    const enrolled = new GenLayout(
      { domain: `${root}/{m}`, backend: '/p/{m}/src' },
      '.',
    );
    const notes = planOperation(
      parseArgs(['uc', 'stream.student', 'complete-student'], enrolled),
    ).notes;
    expect(notes).not.toContainEqual(NOTE);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const read = (name: string) => {
  const p = plan('uc', name);
  return {
    paths: p.files.map((f) => f.path),
    def: content(p, `/d/stream/student/uc/${name}.uc.ts`),
    impl: content(p, `/p/stream/src/student/uc/${name}.uc.ts`),
    test: content(p, `/p/stream/src/student/uc/${name}.uc.test.ts`),
    edits: p.edits.map((e) => e.path),
    notes: p.notes ?? [],
  };
};

test('uc get-…: запрос по id — отдаёт view(), не пишет; тест — только NOT_FOUND', () => {
  const { def, impl, test: spec, notes } = read('get-student');
  expect(def).toContain("type: 'query',");
  expect(def).toContain('output: StudentState,');
  expect(def).toContain('errors: [StudentErrors.NOT_FOUND],');
  expect(def).not.toContain('emits');
  expect(impl).toContain('return ok(student.view());');
  expect(impl).not.toContain('uow');
  expect(spec).toContain("it('нет агрегата — STUDENT_NOT_FOUND', ");
  expect(spec).not.toContain('repo.saved');
  expect(notes[0]).toBe(template('get', 'чтение одного по id'));
});

test('uc list-…: запрос без входа — пустой список с TODO выборки; теста и правок порта нет', () => {
  const { paths, def, impl, edits, notes } = read('list-students');
  expect(def).toContain("type: 'query',");
  expect(def).toContain('input: v.object({}),');
  expect(def).toContain('output: v.array(StudentState),');
  expect(def).toContain('errors: [],');
  expect(def).not.toContain('emits');
  expect(impl).toContain('// TODO: пока всегда пусто.');
  expect(impl).toContain('return ok([]);');
  expect(impl).not.toContain('uow');
  // Без find* в порту: какие записи и чьи, генератор не знает.
  expect(paths).toEqual([
    '/d/stream/student/uc/list-students.uc.ts',
    '/p/stream/src/student/uc/list-students.uc.ts',
    '/p/stream/src/student/student.repo.fake.ts',
  ]);
  expect(edits.filter((e) => e.includes('repo'))).toEqual([]);
  expect(notes.slice(0, 3)).toEqual([
    template('list', 'чтение списка'),
    'Список пока пуст: выборка — свой метод find* в порту /p/stream/src/student/student.repo.ts, в json-repo и фейке (node_modules/dmg-core/docs/reference/repo-contract.md)',
    NOTE,
  ]);
  // contract.ts — только подсказкой: состав контракта решает автор (D-45).
  expect(edits).not.toContain('/d/stream/contract.ts');
  expect(notes).toContainEqual(
    contractNote('list-students', 'ListStudentsUcDef'),
  );
});

const planCalls = (...calls: string[]) =>
  planOperation(
    parseArgs(
      [
        'er',
        'stream.student',
        'notify-users',
        ...calls.flatMap((c) => ['--calls', c]),
      ],
      layout,
    ),
  );

test('er --calls: контракт объявляет calls, Def — из контракта чужого модуля', () => {
  const p = planCalls('users.get-user', 'audit.log-entry');
  const def = content(p, '/d/stream/student/er/notify-users.er.ts');
  // Домен — относительно и при domainImport: линт домена не пускает свой пакет по имени.
  expect(def).toContain(
    "import { GetUserUcDef } from '../../../users/contract';",
  );
  expect(def).toContain(
    "import { LogEntryUcDef } from '../../../audit/contract';",
  );
  expect(def).toContain('calls: [GetUserUcDef, LogEntryUcDef],');
});

test('er --calls: относительный импорт контракта без domainImport', () => {
  const relative = new GenLayout(
    { domain: '/d/{m}', backend: '/p/{m}/src' },
    '.',
  );
  const p = planOperation(
    parseArgs(
      ['er', 'stream.student', 'notify-users', '--calls', 'users.get-user'],
      relative,
    ),
  );
  expect(content(p, '/d/stream/student/er/notify-users.er.ts')).toContain(
    "import { GetUserUcDef } from '../../../users/contract';",
  );
});

test('er --calls: react зовёт UC через this.call и возвращает Err (ERR-06)', () => {
  const impl = content(
    planCalls('users.get-user'),
    '/p/stream/src/student/er/notify-users.er.ts',
  );
  expect(impl).toContain(
    'const getUserInput: InputOf<typeof GetUserUcDef> = {};',
  );
  expect(impl).toContain('const getUser = await this.call(');
  expect(impl).toContain('if (!getUser.ok) return getUser;');
  expect(impl).toContain('caller: SystemCaller,');
  expect(impl).toContain(
    "import { GetUserUcDef } from '@acme/domain/users/contract';",
  );
});

test('er --calls: dependsOn паспорта — импорт и строка одной группой; подсказка про system и контракт', () => {
  const p = planCalls('users.get-user');
  const deps = p.edits.filter((e) => e.group !== undefined);
  expect(deps).toEqual([
    {
      path: '/d/stream/stream.module.ts',
      marker: '// gen:defs:imports',
      line: "import { UsersModuleDef } from '../users/contract';",
      group: 'dependsOn:users',
    },
    {
      path: '/d/stream/stream.module.ts',
      marker: '// gen:defs:dependsOn',
      line: '    UsersModuleDef,',
      group: 'dependsOn:users',
    },
  ]);
  expect(p.notes).toContain(
    "Вызываемый UC users.get-user: GetUserUcDef — в контракте модуля users (contract.ts, D-45), 'system' — в его callers (D-43)",
  );
});

test('er без --calls — заготовка как прежде: без calls и this.call', () => {
  const p = plan('er', 'fulfill-wish');
  expect(content(p, '/d/stream/student/er/fulfill-wish.er.ts')).not.toContain(
    'calls:',
  );
  expect(
    content(p, '/p/stream/src/student/er/fulfill-wish.er.ts'),
  ).not.toContain('this.call');
  expect(p.edits.some((e) => e.group !== undefined)).toBe(false);
});
