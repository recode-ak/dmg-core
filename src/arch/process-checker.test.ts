import { afterAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { AppDef } from '../domain/contracts/app-def';
import { type AnyModuleDef, ModuleDef } from '../domain/contracts/module-def';
import { type AnyProcessDef, ProcessDef } from '../domain/process/process-def';
import { ExampleArch } from '../testing/example/example.arch';
import {
  AlphaModuleDef,
  BetaModuleDef,
  CreateItemUcDef,
  GetItemUcDef,
  ItemArDef,
  processOf,
  processStage,
} from './arch.fixture';
import { type ArchApp, ArchChecker } from './arch-checker';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** Временный проект с пустым входом графа и файлами: путь → импорты. */
function project(files: Record<string, readonly string[]> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'process-checker-'));
  roots.push(root);
  const all = { 'app.graph.ts': [], ...files };
  for (const [path, specs] of Object.entries(all)) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    const lines = specs.map((spec, i) => `import { v${i} } from '${spec}';`);
    writeFileSync(file, [...lines, 'export {};', ''].join('\n'));
  }
  return root;
}

const appDef = (
  processes: readonly AnyProcessDef[],
  modules: readonly AnyModuleDef[] = [],
) =>
  AppDef.define({
    name: 'app',
    label: 'Приложение',
    description: 'Приложение для проверки процессов.',
    modules,
    processes,
  });

const plain = project();

/** Приложение без раскладки: файлы процессов не сверяются. */
const app = (
  processes: readonly AnyProcessDef[],
  modules: readonly AnyModuleDef[] = [],
): ArchApp => ({
  def: appDef(processes, modules),
  project: plain,
  runners: [],
  graphEntry: join(plain, 'app.graph.ts'),
});

const check = (
  processes: readonly AnyProcessDef[],
  modules: readonly AnyModuleDef[] = [],
): string[] => ArchChecker.of(app(processes, modules)).report();

const to = (stage: string, when = `к ${stage}`) => ({ when, to: stage });
const end = (outcome: string, when = `исход ${outcome}`) => ({
  when,
  outcome,
});

/** Модуль без Def внутри. */
const bare = (name: string, external = false): AnyModuleDef =>
  ModuleDef.define({
    name,
    label: `Модуль ${name}`,
    description: 'Модуль без Def внутри.',
    external,
    dependsOn: [],
    aggregates: [],
    useCases: [],
    reactions: [],
    jobs: [],
  });

describe('ArchChecker — процессы', () => {
  it('1: учебное приложение и приложение без процессов — без нарушений', () => {
    expect(ArchChecker.of(ExampleArch).check()).toEqual([]);
    expect(check([])).toEqual([]);
    expect(check([processOf()])).toEqual([]);
  });

  it('2: имя процесса — kebab; этапы и исходы — сегменты id не с цифры', () => {
    const named = (name: string) => processOf({ name });
    const bad = ['a/b', 'этап', 'my process', 'taskPath', 'a.b', 'a_b'];
    expect(check(bad.map(named))).toEqual(
      bad.map((name) => `MAN-17: процесс ${name}: имя — не kebab-case`),
    );
    const inside = processOf({
      outcomes: { 'ok ok': 'Готово', '1': 'Раз' },
      stages: {
        '1': processStage({ next: [to('a/b'), end('ok ok'), end('1')] }),
        'a/b': processStage({ next: [end('1')] }),
      },
    });
    expect(check([inside])).toEqual([
      'MAN-17: процесс path: имя «1» (этап) начинается с цифры',
      'MAN-17: процесс path: имя «a/b» (этап) — не сегмент id графа',
      'MAN-17: процесс path: имя «1» (исход) начинается с цифры',
      'MAN-17: процесс path: имя «ok ok» (исход) — не сегмент id графа',
    ]);
  });

  it('3: нет этапов — одна строка, пути не проверяются', () => {
    expect(check([processOf({ stages: {} })])).toEqual([
      'MAN-17: процесс path: нет этапов',
    ]);
  });

  it('4: тупик, петля без выхода, недостижимые этап и исход', () => {
    const paths = processOf({
      outcomes: { ok: 'Готово', never: 'Никогда' },
      stages: {
        a: processStage({ next: [to('dead'), to('loop'), end('ok')] }),
        dead: processStage({ next: [] }),
        loop: processStage({ next: [to('loop')] }),
        lost: processStage(),
      },
    });
    expect(check([paths])).toEqual([
      'MAN-17: процесс path: из этапа dead нет пути ни к одному исходу',
      'MAN-17: процесс path: из этапа loop нет пути ни к одному исходу',
      'MAN-17: процесс path: этап lost недостижим от начала',
      'MAN-17: процесс path: исход never недостижим от начала',
    ]);
  });

  it('5: этап и исход достижимы только через продолжения вложенного', () => {
    const inner = processOf({ name: 'inner' });
    const outer = processOf({
      stages: {
        a: processStage({
          outside: false,
          next: [],
          nested: { process: inner, outcomes: { ok: { to: 'b' } } },
        }),
        b: processStage(),
      },
    });
    expect(check([outer, inner])).toEqual([]);
  });

  it('6: повторы операции, участника и перехода', () => {
    const repeated = processOf({
      stages: {
        a: processStage({
          outside: false,
          who: ['u', 'u'],
          operations: [CreateItemUcDef, CreateItemUcDef],
          next: [end('ok', 'готово'), end('ok', 'готово')],
        }),
      },
    });
    expect(check([repeated], [BetaModuleDef])).toEqual([
      'MAN-17: процесс path: этап a — участник u дважды',
      'MAN-17: процесс path: этап a — операция createItem дважды',
      'MAN-17: процесс path: этап a — переход «готово» дважды',
    ]);
    const forked = processOf({
      stages: {
        a: processStage({ next: [to('b', 'готово'), end('ok', 'готово')] }),
        b: processStage(),
      },
    });
    expect(check([forked])).toEqual([]);
  });

  it('7: цели в никуда — по строке, пути они не дают', () => {
    const inner = processOf({ name: 'inner' });
    const nowhere = processOf({
      stages: {
        a: processStage({ next: [to('zz'), to('constructor'), to('b')] }),
        b: processStage({
          outside: false,
          next: [end('toString')],
          nested: { process: inner, outcomes: { ok: { to: 'zz' } } },
        }),
      },
    });
    expect(check([nowhere, inner])).toEqual([
      'MAN-17: процесс path: этап a — этапа zz нет',
      'MAN-17: процесс path: этап a — этапа constructor нет',
      'MAN-17: процесс path: этап b — исхода toString нет',
      'MAN-17: процесс path: этап b — этапа zz нет',
      'MAN-17: процесс path: из этапа a нет пути ни к одному исходу',
      'MAN-17: процесс path: из этапа b нет пути ни к одному исходу',
      'MAN-17: процесс path: исход ok недостижим от начала',
    ]);
    const wide = processOf({
      stages: {
        a: processStage({
          next: [{ when: 'готово', to: undefined, outcome: 'ok' }],
        }),
      },
    });
    expect(check([wide])).toEqual([]);
  });

  it('8: чужой участник, пустой этап, outside с операцией и с вложенным', () => {
    const inner = processOf({ name: 'inner' });
    const stages = processOf({
      stages: {
        a: processStage({ who: ['constructor'], next: [to('b')] }),
        b: processStage({ outside: false, next: [to('c')] }),
        c: processStage({ operations: [CreateItemUcDef], next: [to('d')] }),
        d: processStage({
          nested: { process: inner, outcomes: { ok: { outcome: 'ok' } } },
        }),
      },
    });
    expect(check([stages, inner], [BetaModuleDef])).toEqual([
      'MAN-17: процесс path: этап a — участника constructor нет в actors',
      'MAN-17: процесс path: этап b — нет ни операций, ни вложенного, ни пометки outside',
      'MAN-17: процесс path: этап c — вне программы, но с операциями или вложенным',
      'MAN-17: процесс path: этап d — вне программы, но с операциями или вложенным',
    ]);
  });

  it('9: исход вложенного забыт и лишний', () => {
    const left = processOf({ name: 'left', outcomes: { ok: 'Готово' } });
    const inner = ProcessDef.define({
      name: 'inner',
      label: 'Вложенный',
      description: 'Вложенный процесс.',
      actors: { u: 'Пользователь' },
      outcomes: { done: 'Сделано' },
      stages: {
        a: {
          label: 'Этап',
          description: 'Что происходит на этапе.',
          who: ['u'],
          outside: true,
          next: [{ when: 'готово', outcome: 'done' }],
        },
      },
    });
    const other = ProcessDef.define({
      name: 'other',
      label: 'Другой',
      description: 'Другой вложенный процесс.',
      actors: { u: 'Пользователь' },
      outcomes: { gone: 'Ушёл' },
      stages: {
        a: {
          label: 'Этап',
          description: 'Что происходит на этапе.',
          who: ['u'],
          outside: true,
          next: [{ when: 'готово', outcome: 'gone' }],
        },
      },
    });
    const pick = (first: boolean) => (first ? inner : other);
    // Объединение двух процессов отключает проверку полноты продолжений.
    const outer = ProcessDef.define({
      name: 'path',
      label: 'Путь',
      description: 'Путь с вложенным.',
      actors: { u: 'Пользователь' },
      outcomes: { ok: 'Готово' },
      stages: {
        a: {
          label: 'Этап',
          description: 'Что происходит на этапе.',
          who: ['u'],
          nested: {
            process: pick(false),
            outcomes: { done: { outcome: 'ok' } },
          },
          next: [{ when: 'готово', outcome: 'ok' }],
        },
      },
    });
    expect(check([outer, other, left])).toEqual([
      'MAN-17: процесс path: этап a — исход gone процесса other без продолжения',
      'MAN-17: процесс path: этап a — у процесса other нет исхода done',
    ]);
  });

  it('10: вложенный не в составе; круги вложенности — строка у каждого', () => {
    const holder = (name: string, inner: AnyProcessDef) =>
      processOf({
        name,
        stages: {
          a: processStage({
            outside: false,
            nested: { process: inner, outcomes: { ok: { outcome: 'ok' } } },
          }),
        },
      });
    expect(check([holder('path', processOf({ name: 'inner' }))])).toEqual([
      'MAN-17: процесс path: этап a — вложенный процесс inner не в AppDef.processes',
    ]);
    const self = processOf({ name: 'self' });
    Object.assign(self, { stages: holder('self', self).stages });
    const first = processOf({ name: 'first' });
    const second = holder('second', first);
    Object.assign(first, { stages: holder('first', second).stages });
    expect(check([self, first, second, holder('above', first)])).toEqual([
      'MAN-17: процесс self: вложен сам в себя',
      'MAN-17: процесс first: вложен сам в себя',
      'MAN-17: процесс second: вложен сам в себя',
    ]);
  });

  describe('11: операции этапа — из модулей приложения', () => {
    const uses = (operation: typeof CreateItemUcDef) =>
      processOf({
        stages: {
          a: processStage({ outside: false, operations: [operation] }),
        },
      });

    it('чужого модуля', () => {
      expect(check([uses(CreateItemUcDef)], [bare('gamma')])).toEqual([
        'MAN-17: процесс path: этап a — операция createItem не из модулей приложения',
      ]);
    });

    it('внешнего модуля из dependsOn', () => {
      const outer = ModuleDef.define({
        name: 'beta',
        label: 'Каталог',
        description: 'Внешний модуль.',
        external: true,
        dependsOn: [],
        aggregates: [ItemArDef],
        useCases: [CreateItemUcDef, GetItemUcDef],
        reactions: [],
        jobs: [],
      });
      const gamma = ModuleDef.define({
        name: 'gamma',
        label: 'Гамма',
        description: 'Зависит от внешнего.',
        dependsOn: [outer],
        aggregates: [],
        useCases: [],
        reactions: [],
        jobs: [],
      });
      expect(check([uses(CreateItemUcDef)], [gamma])).toEqual([
        'MAN-17: процесс path: этап a — операция createItem — внешнего модуля beta',
      ]);
    });

    it('модуля замыкания не из состава — только MAN-15', () => {
      expect(check([uses(CreateItemUcDef)], [AlphaModuleDef])).toEqual([
        'MAN-15: приложение app: модуль beta нужен модулю alpha (dependsOn), но не входит в состав',
      ]);
    });
  });

  it('12: имя процесса занято модулем или другим процессом', () => {
    const gamma = ModuleDef.define({
      name: 'gamma',
      label: 'Гамма',
      description: 'Зависит от внешнего.',
      dependsOn: [bare('outer', true)],
      aggregates: [],
      useCases: [],
      reactions: [],
      jobs: [],
    });
    const twice = processOf({ name: 'twice', label: '' });
    expect(
      check(
        [
          processOf({ name: 'gamma' }),
          processOf({ name: 'outer' }),
          processOf({ name: 'same' }),
          processOf({ name: 'same' }),
          twice,
          twice,
        ],
        [gamma],
      ),
    ).toEqual([
      'MAN-16: модуль gamma и процесс gamma: одно имя «gamma» в приложении',
      'MAN-16: модуль outer и процесс outer: одно имя «outer» в приложении',
      'MAN-16: процесс same и процесс same: одно имя «same» в приложении',
      'MAN-16: процесс twice и процесс twice: одно имя «twice» в приложении',
      'MAN-01: процесс twice: пустой label',
    ]);
  });

  describe('13: тексты процесса — MAN-01', () => {
    const texts = (text: string) =>
      processOf({
        label: text,
        description: text,
        actors: { u: text },
        outcomes: { ok: text },
        stages: {
          a: processStage({
            label: text,
            description: text,
            next: [end('ok', text), to('a', text)],
          }),
        },
      });
    const fields = [
      'label',
      'description',
      'участник u',
      'исход ok',
      'label этапа a',
      'description этапа a',
      'when этапа a',
    ];

    it('пустые и из пробелов — нарушения', () => {
      for (const text of ['', '  ']) {
        expect(check([texts(text)])).toEqual(
          fields.map((field) => `MAN-01: процесс path: пустой ${field}`),
        );
      }
    });

    it('заполненный текст — не предупреждение', () => {
      const mixed = processOf({ label: 'TODO: название' });
      expect(
        ArchChecker.of(app([mixed]))
          .todos()
          .map((v) => v.format()),
      ).toEqual(['MAN-01: процесс path: label не заполнен — «TODO: название»']);
    });

    it('TODO — только предупреждения', () => {
      const checker = ArchChecker.of(app([texts(' TODO: текст ')]));
      expect(checker.check()).toEqual([]);
      expect(checker.todos().map((v) => v.format())).toEqual(
        fields.map(
          (field) =>
            `MAN-01: процесс path: ${field} не заполнен — «TODO: текст»`,
        ),
      );
    });
  });

  describe.each([
    ['domain/{m}', 'domain', 'domain/a', 'backend/a'],
    [
      'packages/{m}/domain',
      'packages',
      'packages/a/domain',
      'packages/a/backend',
    ],
  ])('14: файлы процессов, слой %s', (template, root, inside, backend) => {
    const report = (
      processes: readonly AnyProcessDef[],
      files: readonly string[],
      modules: readonly AnyModuleDef[] = [],
    ): string[] => {
      const dir = project(Object.fromEntries(files.map((f) => [f, []])));
      return ArchChecker.of({
        def: appDef(processes, modules),
        project: dir,
        layout: {
          kernel: join(dir, 'kernel'),
          domain: join(dir, template),
          backend: join(dir, template.replace('domain', 'backend')),
          assembly: join(dir, 'assembly'),
        },
        runners: [],
        graphEntry: join(dir, 'app.graph.ts'),
      }).report();
    };

    const home = `${root}/processes`;

    it('пара процесс — файл', () => {
      expect(report([processOf()], [`${home}/path.process.ts`])).toEqual([]);
    });

    it('процесс без файла; некебабное имя файла не требует', () => {
      expect(report([processOf()], [])).toEqual([
        `MAN-17: процесс path: нет файла ${home}/path.process.ts`,
      ]);
      expect(report([processOf({ name: 'taskPath' })], [])).toEqual([
        'MAN-17: процесс taskPath: имя — не kebab-case',
      ]);
    });

    it('файл без процесса', () => {
      expect(report([], [`${home}/old.process.ts`])).toEqual([
        `MAN-17: файл ${home}/old.process.ts: процесса с таким именем нет в AppDef.processes`,
      ]);
    });

    it('файл вне processes/: корень, подпапка, модуль; тест и чужой слой — не процессы', () => {
      const files = [
        `${inside}/a.module.ts`,
        `${backend}/a.module.ts`,
        `${home}/path.process.ts`,
        `${home}/path.process.test.ts`,
        `${root}/path.process.ts`,
        `${home}/sub/path.process.ts`,
        `${inside}/path.process.ts`,
        `${inside}/path.process.test.ts`,
        // У `domain/{m}` реализации лежат вне корня домена.
        ...(root === 'packages' ? [`${backend}/x.process.ts`] : []),
        `${root}/node_modules/dep/dep.process.ts`,
      ];
      const misplaced = (file: string) =>
        `MAN-17: файл ${file}: процесс лежит прямо в ${home}/, без подпапок`;
      expect(report([processOf()], files, [bare('a')]).sort()).toEqual(
        [
          misplaced(`${root}/path.process.ts`),
          misplaced(`${inside}/path.process.ts`),
          // Подпапка processes/ — нарушение раскладки, а не второй раз MAN-17.
          `ARC-13: подпапка ${home}/sub: в ${home}/ — только <имя>.process.ts и их тесты; модуль — на свой уровень, общий словарь — ${root}/<имя>.actors.ts`,
        ].sort(),
      );
    });

    it('processes/ проверяется и при пустом списке процессов', () => {
      expect(report([], [`${home}/helper.ts`])).toEqual([
        `ARC-13: файл ${home}/helper.ts: в ${home}/ — только <имя>.process.ts и их тесты; модуль — на свой уровень, общий словарь — ${root}/<имя>.actors.ts`,
      ]);
    });
  });

  it('15: без раскладки файлы не сверяются', () => {
    const dir = project({ 'domain/old.process.ts': [] });
    const checker = ArchChecker.of({
      ...app([processOf()]),
      project: dir,
      graphEntry: join(dir, 'app.graph.ts'),
    });
    expect(checker.check()).toEqual([]);
  });

  const imports = (
    files: Readonly<Record<string, string[]>>,
    entry?: string,
  ): string[] => {
    const dir = project(files);
    return ArchChecker.of({
      def: appDef([processOf({ name: 'x' })], [bare('a')]),
      project: dir,
      layout: {
        kernel: join(dir, 'kernel'),
        domain: join(dir, 'domain', '{m}'),
        backend: join(dir, 'backend', '{m}'),
        assembly: join(dir, 'assembly'),
      },
      runners: [],
      graphEntry: join(dir, 'app.graph.ts'),
      ...(entry === undefined ? {} : { entry }),
    }).report();
  };

  it('16: модуль не импортирует процесс из processes/ — ARC-04', () => {
    const lines = imports({
      'domain/processes/x.process.ts': [],
      'domain/a/a.module.ts': ['../processes/x.process'],
      'backend/a/a.module.ts': [],
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toStartWith('ARC-04: ');
    expect(lines[0]).toEndWith(
      'импортирует корень слоя domain — соседние модули видны только через их index.ts и по dependsOn: ../processes/x.process',
    );
  });

  it('17: процесс видит контракты модулей и участников, остальное модуля — нет', () => {
    const lines = imports(
      {
        'domain/x.actors.ts': [],
        'domain/processes/x.process.ts': [
          '../x.actors',
          '../a/contract',
          '../a/a.module',
        ],
        'domain/a/contract.ts': [],
        'domain/a/a.module.ts': [],
        'backend/a/a.module.ts': [],
      },
      'contract',
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toStartWith('ARC-04: domain/processes/x.process.ts');
    expect(lines[0]).toContain('../a/a.module');
  });
});
