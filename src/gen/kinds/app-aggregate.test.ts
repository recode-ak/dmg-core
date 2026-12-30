import { expect, test } from 'bun:test';
import { parseArgs } from '../cli';
import { GenLayout } from '../layout';
import { planAppAggregate } from './app-aggregate';

const layout = new GenLayout(
  { domain: '/d/{m}', backend: '/p/{m}/src', domainImport: '@acme/domain/{m}' },
  '.',
);

const plan = planAppAggregate(
  parseArgs(['aggregate', 'stream.student'], layout),
);
const file = (rel: string) =>
  plan.files.find((f) => f.path === `/p/stream/src/${rel}`)?.content ?? '';

test('файлы: порт репозитория, его фейк, JSON-репозиторий и его тест', () => {
  expect(plan.files.map((f) => f.path)).toEqual([
    '/p/stream/src/student/student.repo.ts',
    '/p/stream/src/student/student.repo.fake.ts',
    '/p/stream/src/infra/student.json-repo.ts',
    '/p/stream/src/infra/student.json-repo.test.ts',
  ]);
});

test('порт: Repository<Ar> с поиском по uuid', () => {
  const src = file('student/student.repo.ts');
  expect(src).toContain('export type StudentRepo = Repository<StudentAr> & {');
  expect(src).toContain(
    'findById(uuid: string): Promise<StudentAr | undefined>',
  );
});

test('фейк порта: MemoryRepo со снапшотом StateOf<typeof ArDef>, findById через restored', () => {
  expect(
    file('student/student.repo.fake.ts'),
  ).toBe(`import { StudentAr, StudentArDef } from '@acme/domain/stream';
import type { StateOf } from 'dmg-core';
import { MemoryRepo } from 'dmg-core/testing';
import type { StudentRepo } from './student.repo';

/**
 * Фейк порта \`StudentRepo\` для тестов UC/ER/Job: запись — память базы,
 * \`findById\` — по uuid из памяти. Выборка порта (\`find*\`) со сценарием
 * в \`queries\` теста json-repo — \`this.where\` по ключам снимка и вопрос Ar,
 * как у настоящего; без сценария на фейке (\`on: 'real'\`) — \`this.unanswered\`.
 */
export class StudentRepoFake
  extends MemoryRepo<StudentAr, StateOf<typeof StudentArDef>>
  implements StudentRepo
{
  constructor() {
    super(StudentArDef, StudentAr.restore);
  }

  findById = async (uuid: string) => this.restored(uuid);
}
`);
});

test('фейк порта: длинные имена переносятся, как у biome', () => {
  const long = planAppAggregate(
    parseArgs(['aggregate', 'stream.questionnaire-response-revision'], layout),
  );
  const src =
    long.files.find(
      (f) =>
        f.path ===
        '/p/stream/src/questionnaire-response-revision/questionnaire-response-revision.repo.fake.ts',
    )?.content ?? '';
  expect(src).toContain(`export class QuestionnaireResponseRevisionRepoFake
  extends MemoryRepo<
    QuestionnaireResponseRevisionAr,
    StateOf<typeof QuestionnaireResponseRevisionArDef>
  >
  implements QuestionnaireResponseRevisionRepo
{`);
  expect(src).toContain(`    super(
      QuestionnaireResponseRevisionArDef,
      QuestionnaireResponseRevisionAr.restore,
    );`);
});

test('JSON-репозиторий: реализует порт, состояние разбирает схема Def', () => {
  const src = file('infra/student.json-repo.ts');
  // Длинная шапка — в столбик, как у biome.
  expect(src).toContain(
    'export class StudentJsonRepo\n  extends VersionedRepository<StudentAr>\n  implements StudentRepo\n{',
  );
  expect(src).toContain('protected async stored(uuid: string)');
  expect(src).toContain('protected async write(ar: StudentAr)');
  expect(src).toContain('readonly aggregate = StudentArDef');
  expect(src).toContain('v.array(StudentArDef.state)');
  expect(src).toContain('StudentAr.restore');
  expect(src).toContain("from '../student/student.repo'");
});

test('JSON-репозиторий: файл читает и пишет JsonFile, прямого Bun — нет', () => {
  const src = file('infra/student.json-repo.ts');
  expect(src).toMatch(/import \{[^}]*\bJsonFile\b[^}]*\} from 'dmg-core\/app'/);
  expect(src).toContain('this.file.write(');
  expect(src).toContain('this.file.read(');
  expect(src).not.toContain('Bun.write');
  expect(src).not.toContain('Bun.file');
});

test('JSON-репозиторий: короткая шапка — в одну строку', () => {
  const short = planAppAggregate(parseArgs(['aggregate', 'stream.x'], layout));
  const src =
    short.files.find((f) => f.path === '/p/stream/src/infra/x.json-repo.ts')
      ?.content ?? '';
  expect(src).toContain(
    'export class XJsonRepo extends VersionedRepository<XAr> implements XRepo {',
  );
});

test('тест репозитория: вход создания — одна константа Create<A>', () => {
  const src = file('infra/student.json-repo.test.ts');
  expect(src).toContain(
    'const createInput: CreateStudent = {\n  uuid: ID,\n};',
  );
  expect(src).toContain('StudentAr.create({ ...createInput, uuid }, T0)');
  expect(src).toContain(`import {
  type CreateStudent,
  StudentAr,
  type StudentArDef,
} from '@acme/domain/stream';`);
});

test('тест репозитория: контрактный набор на порту, фейке и restore Ar', () => {
  const src = file('infra/student.json-repo.test.ts');
  expect(src).toContain(
    "import { expectOk, RepoContract } from 'dmg-core/testing';",
  );
  expect(src).toContain(
    'new RepoContract<StudentAr, StateOf<typeof StudentArDef>, StudentRepo>({',
  );
  expect(src).toContain("name: 'StudentJsonRepo',");
  expect(src).toContain('real: (path) => new StudentJsonRepo(path),');
  expect(src).toContain('fake: () => new StudentRepoFake(),');
  expect(src).toContain('restore: StudentAr.restore,');
  expect(src).toContain('}).describe();');
  expect(src).not.toContain('VersionConflict');
  expect(src).not.toContain('mkdtemp');
});

test('правки: порт попадает в Deps модуля, репозиторий — во вход пакета', () => {
  const mod = '/p/stream/src/stream.module.ts';
  const index = '/p/stream/src/index.ts';
  expect(
    plan.edits.filter((e) => e.path !== 'src/runners/assembly/app.ts'),
  ).toEqual([
    {
      path: mod,
      marker: '// gen:defs:imports',
      line: "import type { StudentRepo } from './student/student.repo';",
    },
    {
      path: mod,
      marker: '// gen:deps',
      line: '  readonly studentRepo: StudentRepo;',
    },
    {
      path: index,
      marker: '// gen:exports',
      line: "export type { StudentRepo } from './student/student.repo';",
    },
    {
      path: index,
      marker: '// gen:exports',
      line: "export { StudentJsonRepo } from './infra/student.json-repo';",
    },
  ]);
});

test('правки app.ts: импорт JSON-репозитория и репозиторий в фабрике модуля', () => {
  const mono = new GenLayout(
    {
      domain: 'domain/src/{m}',
      backend: 'modules/{m}/src',
      domainImport: '@acme/domain/{m}',
      package: '@acme/{m}',
      assembly: 'app/src',
    },
    '/r',
  );
  const edits = planAppAggregate(
    parseArgs(['aggregate', 'stream.student'], mono),
  ).edits.filter((e) => e.path === '/r/app/src/app.ts');
  expect(edits).toEqual([
    {
      path: '/r/app/src/app.ts',
      marker: '// gen:imports',
      line: "import { StudentJsonRepo } from '@acme/stream';",
      group: 'repo:stream.student',
    },
    {
      path: '/r/app/src/app.ts',
      marker: '// gen:repos:stream',
      line: [
        '            studentRepo: new StudentJsonRepo(',
        "              join(env.dataDir, 'stream.student.json'),",
        '            ),',
      ].join('\n'),
      group: 'repo:stream.student',
    },
  ]);
});

test('длинный репозиторий в app.ts — аргумент на своей строке, как у biome', () => {
  const single = new GenLayout(GenLayout.defaults, '/r');
  const edits = planAppAggregate(
    parseArgs(['aggregate', 'stream.attendance-record'], single),
  ).edits.filter((e) => e.path === '/r/src/runners/assembly/app.ts');
  expect(edits).toEqual([
    {
      path: '/r/src/runners/assembly/app.ts',
      marker: '// gen:imports',
      line: "import { AttendanceRecordJsonRepo } from '../../backend/stream';",
      group: 'repo:stream.attendance-record',
    },
    {
      path: '/r/src/runners/assembly/app.ts',
      marker: '// gen:repos:stream',
      line: [
        '            attendanceRecordRepo: new AttendanceRecordJsonRepo(',
        "              join(env.dataDir, 'stream.attendance-record.json'),",
        '            ),',
      ].join('\n'),
      group: 'repo:stream.attendance-record',
    },
  ]);
});

test('длинное имя: импорт JSON-репозитория в app.ts — одна строка (одно имя biome не переносит)', () => {
  const mono = new GenLayout(
    {
      domain: 'domain/src/{m}',
      backend: 'modules/{m}/src',
      domainImport: '@acme/domain/{m}',
      package: '@acme/{m}',
      assembly: 'app/src',
    },
    '/r',
  );
  const [imp] = planAppAggregate(
    parseArgs(
      ['aggregate', 'notification-settings.delivery-channel-preferences'],
      mono,
    ),
  ).edits.filter((e) => e.path === '/r/app/src/app.ts');
  expect(imp?.line).toBe(
    "import { DeliveryChannelPreferencesJsonRepo } from '@acme/notification-settings';",
  );
});

test('join не влезает и на своей строке — аргументы join в столбик, как у biome', () => {
  const single = new GenLayout(GenLayout.defaults, '/r');
  const [, repo] = planAppAggregate(
    parseArgs(
      ['aggregate', 'professional-development.certification-application'],
      single,
    ),
  ).edits.filter((e) => e.path === '/r/src/runners/assembly/app.ts');
  expect(repo?.line).toBe(
    [
      '            certificationApplicationRepo: new CertificationApplicationJsonRepo(',
      '              join(',
      '                env.dataDir,',
      "                'professional-development.certification-application.json',",
      '              ),',
      '            ),',
    ].join('\n'),
  );
});

test('репозиторий не влезает и с new (агрегат от 25 букв) — new на своей строке, как у biome', () => {
  const single = new GenLayout(GenLayout.defaults, '/r');
  const repoLine = (a: string) =>
    planAppAggregate(
      parseArgs(['aggregate', `notify.${a}`], single),
    ).edits.find((e) => e.marker === '// gen:repos:notify')?.line;
  // 25 букв — порог: при 24 `key: new X(` ещё на одной строке.
  expect(repoLine('delivery-channel-settings-ab')).toBe(
    [
      '            deliveryChannelSettingsAbRepo:',
      '              new DeliveryChannelSettingsAbJsonRepo(',
      "                join(env.dataDir, 'notify.delivery-channel-settings-ab.json'),",
      '              ),',
    ].join('\n'),
  );
  expect(repoLine('delivery-channel-preferences-xyz')).toBe(
    [
      '            deliveryChannelPreferencesXyzRepo:',
      '              new DeliveryChannelPreferencesXyzJsonRepo(',
      '                join(',
      '                  env.dataDir,',
      "                  'notify.delivery-channel-preferences-xyz.json',",
      '                ),',
      '              ),',
    ].join('\n'),
  );
});

test('тест json-repo: типы RepoContract и объект — три формы biome (9, 10 и 11 букв)', () => {
  const head = (a: string) => {
    const src = planAppAggregate(
      parseArgs(['aggregate', `stream.${a}`], layout),
    ).files.find((f) => f.path.endsWith('.json-repo.test.ts'))?.content;
    const from = src?.indexOf('new RepoContract<') ?? 0;
    return src?.slice(from, src.indexOf('  real:', from));
  };
  expect(head('abcdefghi')).toBe(
    "new RepoContract<AbcdefghiAr, StateOf<typeof AbcdefghiArDef>, AbcdefghiRepo>({\n  name: 'AbcdefghiJsonRepo',\n",
  );
  expect(head('abcdefghij')).toBe(
    "new RepoContract<AbcdefghijAr, StateOf<typeof AbcdefghijArDef>, AbcdefghijRepo>(\n  {\n    name: 'AbcdefghijJsonRepo',\n  ",
  );
  expect(head('abcdefghijk')).toBe(
    "new RepoContract<\n  AbcdefghijkAr,\n  StateOf<typeof AbcdefghijkArDef>,\n  AbcdefghijkRepo\n>({\n  name: 'AbcdefghijkJsonRepo',\n",
  );
});
