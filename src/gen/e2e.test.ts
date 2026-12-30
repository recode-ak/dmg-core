/**
 * Приёмка генераторов: срез module → aggregate → uc (создание и операция
 * над агрегатом) → er → job → dcs → dqs создаётся во временном проекте с
 * раскладкой по умолчанию и проходит biome, tsc, bun test и ArchChecker без
 * ручных правок. Второй срез — с очень длинными именами модуля, агрегата и
 * операций: шаблоны переносят строки так же, как biome (CODE-01). Проект
 * лежит во временном каталоге ОС: внутри пакета его тесты подхватывал
 * параллельный `bun test`. `dmg-core`, `valibot` и типы разрешаются через
 * ссылки в его `node_modules`; в конце проект удаляется.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { type ArchApp, ArchChecker } from '../arch';
import { AppSources } from '../cli/scaffold/app-sources';
import { ScaffoldLayout } from '../cli/scaffold/scaffold-layout';
import { AppDef } from '../domain/contracts/app-def';
import { GenLayout } from './layout';
import { runGen } from './main';

const PKG = join(import.meta.dir, '../..');
const MODULE = 'genprobe';
/** Модуль и агрегат с длинными именами — проверка переносов строк. */
const LONG = 'learning-progress-analytics';
const LONG_AGG = `${LONG}.questionnaire-response-revision`;
/** UC длинного модуля, который зовёт реакция `genprobe` (`gen er --calls`) */
const CALLED = 'create-questionnaire-response-revision';
let project: string;

async function sh(
  cmd: string[],
  cwd = PKG,
): Promise<{ code: number; text: string }> {
  const proc = Bun.spawn(cmd, { cwd, stdout: 'pipe', stderr: 'pipe' });
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { code: await proc.exited, text: out + err };
}

beforeAll(() => {
  project = mkdtempSync(join(tmpdir(), 'dmg-gen-e2e-'));
  const modules = join(project, 'node_modules');
  mkdirSync(modules);
  symlinkSync(PKG, join(modules, 'dmg-core'));
  mkdirSync(join(modules, '@types'));
  for (const dep of ['valibot', '@types/bun', '@types/node']) {
    const dir = dirname(Bun.resolveSync(`${dep}/package.json`, PKG));
    symlinkSync(dir, join(modules, dep));
  }
  writeFileSync(
    join(project, 'tsconfig.json'),
    JSON.stringify({ extends: join(PKG, 'tsconfig.json'), include: ['src'] }),
  );
  // Вход графа `probeApp` проверяется и без единиц: файл должен быть.
  writeFileSync(join(project, `${MODULE}.graph.ts`), '');
  seedAssembly();
  const layout = new GenLayout(GenLayout.defaults, project);
  const steps = [
    ['module', MODULE],
    ['aggregate', `${MODULE}.student`],
    ['uc', `${MODULE}.student`, 'create-student'],
    ['uc', `${MODULE}.student`, 'complete-student'],
    ['uc', `${MODULE}.student`, 'get-student'],
    ['uc', `${MODULE}.student`, 'list-students'],
    ['uc', `${MODULE}.student`, 'active-students', '--as', 'list'],
    // Второй агрегат модуля: в `Deps` два репозитория.
    ['aggregate', `${MODULE}.enrollment`],
    ['uc', `${MODULE}.enrollment`, 'create-enrollment'],
    ['uc', `${MODULE}.enrollment`, 'close-enrollment'],
    ['er', `${MODULE}.student`, 'react-student'],
    ['job', `${MODULE}.student`, 'sweep-students'],
    ['dcs', MODULE, 'progress'],
    ['dqs', MODULE, 'navigation'],
    ['module', LONG],
    ['aggregate', LONG_AGG],
    ['uc', LONG_AGG, 'create-questionnaire-response-revision'],
    ['uc', LONG_AGG, 'archive-questionnaire-response-revision'],
    ['uc', LONG_AGG, 'get-questionnaire-response-revision'],
    ['uc', LONG_AGG, 'list-questionnaire-response-revisions'],
    ['uc', LONG_AGG, 'list-questionnaire-response-revisions-awaiting-approval'],
    ['er', LONG_AGG, 'react-to-questionnaire-response-revision'],
    ['job', LONG_AGG, 'sweep-stale-questionnaire-response-revisions'],
    // Вид расписания (`--schedule`) с очень длинным именем: константа и поле
    // `intervalMs` длиннее строки biome.
    ...['dailyAt', 'interval', 'weeklyAt', 'monthlyAt'].map((kind) => [
      'job',
      LONG_AGG,
      `synchronize-questionnaire-response-revisions-with-registry-${kind.toLowerCase()}`,
      '--schedule',
      kind,
    ]),
    // Реакция, зовущая UC чужого модуля (вход UC создания пуст — заготовка
    // компилируется без правок); длинное имя — перенос параметра `_event`.
    [
      'er',
      `${MODULE}.student`,
      'note-questionnaire-response-revision-created',
      '--calls',
      `${LONG}.${CALLED}`,
    ],
  ];
  for (const step of steps) {
    const lines: string[] = [];
    const code = runGen([...step, '--write'], layout, (l) => lines.push(l));
    if (code !== 0) {
      throw new Error(`gen ${step.join(' ')}: ${lines.join('\n')}`);
    }
  }
  calledByOtherModule(layout);
});

/**
 * Корень сборки каркаса: `gen` вписывает в `app.ts` модули и репозитории, а
 * biome и tsc проверяют вставленное.
 */
function seedAssembly(): void {
  const files = new AppSources(ScaffoldLayout.of('single', MODULE)).files();
  for (const { path, content } of files) {
    if (
      !/(assembly\/app(\.types|-caller-resolver)?|app-user)\.ts$/.test(path)
    ) {
      continue;
    }
    const target = join(project, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

/**
 * Шаги, которые `gen er --calls` подсказывает автору чужого модуля (решение
 * его автора, генератор их не делает): Def UC — в контракт модуля (D-45),
 * `'system'` — в `callers` (D-43).
 */
function calledByOtherModule(layout: GenLayout): void {
  const dir = layout.domainDir(LONG);
  const agg = LONG_AGG.split('.')[1] ?? '';
  const uc = join(dir, agg, 'uc', `${CALLED}.uc.ts`);
  const text = readFileSync(uc, 'utf8');
  const opened = text.replace(
    "callers: ['user'],",
    "callers: ['user', 'system'],",
  );
  // Шаблон UC сменился — шаг пробы надо поправить, а не молча пропустить.
  if (opened === text) throw new Error(`${uc}: нет строки callers заготовки`);
  writeFileSync(uc, opened);
  const contract = join(dir, 'contract.ts');
  writeFileSync(
    contract,
    `${readFileSync(contract, 'utf8')}export { CreateQuestionnaireResponseRevisionUcDef } from './${agg}/uc/${CALLED}.uc';\n`,
  );
}
afterAll(() => rmSync(project, { recursive: true, force: true }));

test('biome чист', async () => {
  // Код и вывод вместе: при падении видно, что именно нашёл biome.
  const res = await sh(['bunx', 'biome', 'check', join(project, 'src')]);
  // Предупреждение biome — тоже правка в коде продукта: заготовка без них.
  // Проверка до toMatchObject: bun подменяет в объекте поле на матчер.
  expect(res.text).not.toMatch(/Found \d+ warning/);
  expect(res).toMatchObject({
    code: 0,
    text: expect.stringContaining('No fixes'),
  });
}, 60_000);

test('tsc чист', async () => {
  const res = await sh(['bunx', 'tsc', '--noEmit', '-p', project]);
  expect(res.text).toBe('');
  expect(res.code).toBe(0);
}, 120_000);

test('опечатка в ключе deps теста UC — tsc красный', async () => {
  const uc = join(
    layoutOf().backendDir(MODULE),
    'enrollment/uc/close-enrollment.uc.test.ts',
  );
  const text = readFileSync(uc, 'utf8');
  const typo = text.replace('enrollmentRepo: repo', 'enrolmentRepo: repo');
  // Заготовка сменилась — пробу надо поправить, а не молча пропустить.
  expect(typo).not.toBe(text);
  writeFileSync(uc, typo);
  try {
    const res = await sh(['bunx', 'tsc', '--noEmit', '-p', project]);
    expect(res.text).toContain('TS2561');
  } finally {
    writeFileSync(uc, text);
  }
}, 120_000);

test('тесты заготовок зелёные', async () => {
  const res = await sh(['bun', 'test'], project);
  expect(res.text).toContain(' 0 fail');
  expect(res.code).toBe(0);
}, 120_000);

const layoutOf = () => new GenLayout(GenLayout.defaults, project);

async function probeApp(): Promise<ArchApp> {
  const layout = layoutOf();
  const domain = await import(layout.domainDir(MODULE));
  const long = await import(layout.domainDir(LONG));
  return {
    def: AppDef.define({
      name: MODULE,
      label: 'Проба',
      description: 'Приложение пробных модулей.',
      modules: [
        domain.GenprobeModuleDef,
        long.LearningProgressAnalyticsModuleDef,
      ],
    }),
    project,
    layout: layout.dirs(),
    // Как у каркаса `init`: чужой модуль — через его contract (ARC-04, D-45).
    entry: 'contract',
    runners: [],
    graphEntry: join(project, `${MODULE}.graph.ts`),
  };
}

test('TODO заготовок — все в предупреждениях MAN-01, без пропусков', async () => {
  const app = await probeApp();
  const todos = ArchChecker.of(app)
    .todos()
    .map((v) => v.format());
  // Каждый текст с TODO, который gen пишет в домене, — одно предупреждение.
  const field = /\b(?:label|description|denyMessage):\s*'TODO/g;
  let written = 0;
  for (const m of [MODULE, LONG]) {
    const dir = layoutOf().domainDir(m);
    for (const f of new Bun.Glob('**/*.ts').scanSync({ cwd: dir })) {
      if (f.endsWith('.test.ts')) continue;
      const text = await Bun.file(join(dir, f)).text();
      written += text.match(field)?.length ?? 0;
    }
  }
  expect(todos).toHaveLength(written);
  for (const part of [
    'агрегат genprobe.student статус active: label',
    'политика genprobe/student/student.policy.ts:',
    ': denyMessage не заполнен',
    'UC genprobe.createStudent: label',
  ]) {
    expect(todos.some((t) => t.includes(part))).toBe(true);
  }
});

test('ArchChecker без нарушений', async () => {
  const app = await probeApp();
  expect(
    ArchChecker.of(app)
      .check()
      .map((v) => v.format()),
  ).toEqual([]);
});
