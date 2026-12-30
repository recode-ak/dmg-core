/** `gen uc|er|job <m>.<agg> <name>` — пара контракт ↔ реализация (naming.md §3). */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import {
  type GenArgs,
  type ScheduleKind,
  UC_TEMPLATES,
  type UcTemplate,
} from '../cli';
import {
  LINE_WIDTH,
  namedImport,
  sortImports,
  sortNames,
} from '../import-order';
import { kindNames, toCamel, toPascal, toUpperSnake } from '../naming';
import type { GenPlan, PlannedEdit, PlannedFile } from '../plan';
import { fit, list } from '../wrap';
import { planRepoFake, repoFakeRel } from './app-aggregate';

type OpKind = 'uc' | 'er' | 'job';

interface Ctx {
  m: string;
  a: string;
  name: string;
  kind: OpKind;
  /** `StreamDeps` */
  deps: string;
  /** `Student` */
  agg: string;
  className: string;
  defName: string;
  /** `complete-student.uc` — без `.ts` */
  base: string;
  /** Спецификатор импорта домена из каталога реализации */
  domain: string;
  /** UC чужих модулей из `--calls` (только `er`) */
  calls: readonly Called[];
  /** Вид расписания `--schedule` (только `job`) */
  schedule: ScheduleKind;
  /** Заготовка (только `uc`) */
  as: UcTemplate;
}

/** UC чужого модуля, который зовёт реакция (`gen er --calls`) */
interface Called {
  /** `users` */
  module: string;
  /** `get-user` */
  uc: string;
  /** `GetUserUcDef` */
  defName: string;
  /** `UsersModuleDef` */
  moduleDef: string;
  /** Контракт чужого модуля из каталога контракта реакции */
  fromContract: string;
  /** Контракт чужого модуля из каталога реализации реакции */
  fromImplementation: string;
  /** Контракт чужого модуля из паспорта своего модуля */
  fromModule: string;
}

/**
 * `export const X = Def.define({ … });` в форме biome: шапка в строку, если
 * влезает, иначе перенос после `=` и тело на уровень глубже. `body` — строки
 * объекта по отступу `pad` (переносы по ширине — на своём уровне).
 */
function defineObject(
  name: string,
  call: string,
  body: (pad: string) => string,
): string {
  const head = `export const ${name} = ${call}({`;
  return head.length <= LINE_WIDTH
    ? `${head}\n${body('  ')}\n});`
    : `export const ${name} =\n  ${call}({\n${body('    ')}\n  });`;
}

/**
 * Шаблоны файлов операции одного вида: контракт в домене, реализация в
 * прикладном слое и тест реализации — один сценарий вида или ничего
 * (D-127). Теста контракта нет: Def держат тип, arch:check и снимок (D-126).
 * Вид — строка CLI (`uc|er|job`): шаблон выбирается таблицей `TEMPLATES`.
 */
abstract class OperationTemplate {
  constructor(protected readonly c: Ctx) {}

  /** Маркер списка в паспорте и карте модуля. */
  abstract readonly list: string;

  abstract contract(): string;

  abstract implementation(): string;

  /** Тест реализации; `undefined` — у заготовки вида нет своего сценария. */
  abstract implementationTest(): string | undefined;

  protected get moduleDef(): string {
    return `${toPascal(this.c.m)}ModuleDef`;
  }

  /**
   * Шапка класса реализации: база вида с Def, `Deps` и прочими типовыми
   * аргументами — в форме biome.
   */
  protected classHeader(base: string, ...extra: string[]): string {
    const c = this.c;
    return list(
      '',
      `export class ${c.className} extends ${base}<`,
      [`typeof ${c.defName}`, c.deps, ...extra],
      '> {',
      { comma: false },
    );
  }

  /** Конструктор реализации (D-43): модуль передаёт себя, наследник — в `super`. */
  protected get constructorBlock(): string {
    const c = this.c;
    return `${list('  ', 'constructor(', [`deps: ${c.deps}`, `module: typeof ${this.moduleDef}`], ') {')}
${list('    ', 'super(', [c.defName, 'deps', 'module'], ');')}
  }`;
  }

  /**
   * `<lhs>new <Класс>(deps as <M>Deps, <M>ModuleDef);` с отступом `pad`:
   * приведение здесь, а литерал `Partial<<M>Deps>` проверяет ключи и типы.
   */
  protected newImpl(pad: string, lhs: string): string {
    return list(
      pad,
      `${lhs}new ${this.c.className}(`,
      [`deps as ${this.c.deps}`, this.moduleDef],
      ');',
    );
  }

  /**
   * Импорт Def операции и типа паспорта модуля (его передаёт `ModuleFromDef`,
   * база берёт из него `ref`, D-43).
   */
  private domainImport(): string {
    return namedImport(
      sortNames([this.c.defName, `type ${this.moduleDef}`]),
      this.c.domain,
    );
  }

  /** Импорты реализации: Def и паспорт, `ok`, база вида, `Deps` модуля. */
  protected implementationImports(...lines: string[]): string {
    return sortImports([
      this.domainImport(),
      "import { ok } from 'dmg-core';",
      ...lines,
      `import type { ${this.c.deps} } from '../../${this.c.m}.module';`,
    ]);
  }
}

/**
 * UC: `UseCaseDef` и реализация на `UseCaseFromDef` по заготовке (`UcTemplate`):
 * `create` создаёт агрегат (`created` публикует `<A>Ar.create`); `update` —
 * `load` агрегата по id (`NOT_FOUND`), `emits` пуст (MAN-06); `get` — та же
 * загрузка, выход — `view()`; `list` — пустой список и TODO выборки: порт
 * репозитория умеет только `findById`, метод к нему добавляет автор.
 * Репозиторий — `<a>Repo` из `Deps`.
 */
class UseCaseTemplate extends OperationTemplate {
  readonly list = 'useCases';

  /** Чтение: `type: 'query'`, без событий и UoW (MAN-14) */
  private get reads(): boolean {
    return this.c.as === 'get' || this.c.as === 'list';
  }

  /** Операция над одним агрегатом: вход — его id, `load` — `NOT_FOUND` */
  private get loads(): boolean {
    return this.c.as === 'update' || this.c.as === 'get';
  }

  /** `student` — ключ агрегата в загруженном */
  private get key(): string {
    return toCamel(this.c.a);
  }

  /** `studentId` — id агрегата во входе, выходе и payload ошибки */
  private get idField(): string {
    return `${this.key}Id`;
  }

  /** `studentRepo` — репозиторий агрегата в `Deps` */
  private get repo(): string {
    return `${this.key}Repo`;
  }

  /** Схема `{ <a>Id }` из поля состояния — в строку, в столбик или с переносом значения. */
  private idSchema(pad: string, prop: 'input' | 'output'): string {
    const field = `${this.idField}:`;
    const value = `${this.c.agg}State.entries.uuid`;
    return fit(
      `${pad}${prop}: v.object({ ${field} ${value} }),`,
      `${pad}${prop}: v.object({\n${pad}  ${field} ${value},\n${pad}}),`,
      `${pad}${prop}: v.object({\n${pad}  ${field}\n${pad}    ${value},\n${pad}}),`,
    );
  }

  /** Кому видно прочитанное: `allowAll` заготовки не отсекает чужое. */
  private accessTodo(pad: string): string[] {
    switch (this.c.as) {
      case 'get':
        return [
          `${pad}// TODO: allowAll — запись видит любой из callers; только свою —`,
          `${pad}// правило ${this.c.agg}Policy.`,
        ];
      case 'list':
        return [
          `${pad}// Чужие записи отсекает выборка, а не право: владелец — из`,
          `${pad}// this.subject(caller), не из входа.`,
        ];
      default:
        return [];
    }
  }

  contract(): string {
    const c = this.c;
    const A = c.agg;
    // Файл агрегата → имя из него: создание публикует событие, операция
    // над существующим отвечает ошибкой «не найден», список — ни то ни другое.
    const own: [string, string][] = [
      ['ar', 'ArDef'],
      ...(c.as === 'create' ? [['events', 'Events'] as [string, string]] : []),
      ...(this.loads ? [['errors', 'Errors'] as [string, string]] : []),
      ['state', 'State'],
    ];
    const imports = own
      .map(([file, n]) => `import { ${A}${n} } from '../${c.a}.${file}';`)
      .join('\n');
    const io: Record<UcTemplate, (pad: string) => string[]> = {
      create: (pad) => [
        `${pad}input: v.object({}),`,
        this.idSchema(pad, 'output'),
        `${pad}errors: [],`,
        `${pad}emits: [${A}Events.created],`,
      ],
      update: (pad) => [
        this.idSchema(pad, 'input'),
        `${pad}output: v.object({}),`,
        `${pad}errors: [${A}Errors.NOT_FOUND],`,
        `${pad}// TODO: событие операции — в события агрегата и сюда; объявленное`,
        `${pad}// событие должен кто-то публиковать (MAN-06), \`created\` — UC создания.`,
        `${pad}emits: [],`,
      ],
      get: (pad) => [
        this.idSchema(pad, 'input'),
        ...outputHint(pad),
        `${pad}output: ${A}State,`,
        `${pad}errors: [${A}Errors.NOT_FOUND],`,
      ],
      list: (pad) => [
        `${pad}input: v.object({}),`,
        ...outputHint(pad),
        list(pad, 'output: v.array(', [`${A}State`], '),'),
        `${pad}errors: [],`,
      ],
    };
    // Наружу уходит всё состояние: сузить — решение автора.
    const outputHint = (pad: string) => [
      `${pad}// Наружу — всё состояние агрегата; нужна часть —`,
      `${pad}// v.pick(${A}State, ['uuid', …]).`,
    ];
    const body = (pad: string) =>
      [
        `${pad}name: '${toCamel(c.name)}',`,
        `${pad}label: 'TODO: название операции',`,
        `${pad}description: 'TODO: что ${this.reads ? 'показывает' : 'делает'} операция',`,
        `${pad}type: '${this.reads ? 'query' : 'command'}',`,
        `${pad}aggregate: ${A}ArDef,`,
        `${pad}// Раннер каркаса: \`call <m>.<uc> --user <uuid>\` — пользователь (до`,
        `${pad}// модуля пользователей — без ролей), без --user — гость: открыть UC`,
        `${pad}// ему — 'guest' в callers (guides/project.md §7).`,
        `${pad}callers: ['user'],`,
        ...this.accessTodo(pad),
        `${pad}policy: allowAll,`,
        ...io[c.as](pad),
      ].join('\n');
    return `import { allowAll, UseCaseDef } from 'dmg-core';
import * as v from 'valibot';
${imports}

${defineObject(c.defName, 'UseCaseDef.define', body)}
`;
  }

  implementation(): string {
    const c = this.c;
    const A = c.agg;
    if (c.as === 'list') return this.listImplementation();
    const domainNames =
      c.as === 'create'
        ? [c.defName, `${A}Ar`, `type ${this.moduleDef}`]
        : [c.defName, `type ${A}Ar`, `${A}Errors`, `type ${this.moduleDef}`];
    const imports = sortImports([
      namedImport(sortNames(domainNames), c.domain),
      ...(c.as === 'get'
        ? [
            "import { ok } from 'dmg-core';",
            "import { type ParsedInputOf, UseCaseFromDef } from 'dmg-core/app';",
          ]
        : [
            "import { type Caller, type Identified, ok } from 'dmg-core';",
            "import {\n  type ParsedInputOf,\n  type UnitOfWork,\n  UseCaseFromDef,\n} from 'dmg-core/app';",
          ]),
      `import type { ${c.deps} } from '../../${c.m}.module';`,
    ]);
    const input = list(
      '',
      'type Input = ParsedInputOf<',
      [`typeof ${c.defName}`],
      '>;',
      {
        comma: false,
      },
    );
    const types = !this.loads
      ? input
      : `${input}

/** Загруженное: агрегат операции — его видят Policy и \`execute\`. */
${fit(
  `type Loaded = { readonly ${this.key}: ${A}Ar };`,
  `type Loaded = {\n  readonly ${this.key}: ${A}Ar;\n};`,
)}`;
    return `${imports}

${types}

${this.classHeader('UseCaseFromDef', this.loads ? 'Loaded' : 'undefined')}
${this.constructorBlock}

${this.body()}
}
`;
  }

  private body(): string {
    switch (this.c.as) {
      case 'create':
        return this.createBody();
      case 'get':
        return this.getBody();
      default:
        return this.updateBody();
    }
  }

  /**
   * Список: порт репозитория умеет только `findById`, и какую выборку к нему
   * добавить, решает автор — до неё ответ пуст.
   */
  private listImplementation(): string {
    const c = this.c;
    return `${this.implementationImports("import { UseCaseFromDef } from 'dmg-core/app';")}

${this.classHeader('UseCaseFromDef', 'undefined')}
${this.constructorBlock}

  protected async load() {
    return ok(undefined);
  }

  protected async execute() {
    // TODO: пока всегда пусто. Выборка — свой метод find* в порту ${c.agg}Repo:
    //   const rows = await this.resolve.${this.repo}.find…(…);
    //   return ok(rows.map((row) => row.view()));
    return ok([]);
  }
}
`;
  }

  /** `uow.register(<ar>, this.resolve.<a>Repo);` */
  private register(ar: string): string {
    return list(
      '    ',
      'uow.register(',
      [ar, `this.resolve.${this.repo}`],
      ');',
    );
  }

  private createBody(): string {
    const A = this.c.agg;
    return `  protected async load() {
    return ok(undefined);
  }

  protected async execute(
    _input: Input,
    _loaded: undefined,
    uow: UnitOfWork,
    _caller: Caller<Identified>,
  ) {
    // TODO: поля из input — в Create${A}; uuid — снаружи агрегата
${list('    ', `const created = ${A}Ar.create(`, ['{ uuid: crypto.randomUUID() }', 'this.now()'], ');')}
    if (!created.ok) return created;
${this.register('created.value')}
${list('    ', 'return ok({', [`${this.idField}: created.value.uuid`], '});', { space: true })}
  }`;
  }

  /** `load` агрегата по id из входа или `NOT_FOUND`. */
  private loadById(): string {
    const A = this.c.agg;
    const key = this.key;
    const id = this.idField;
    const find = `this.resolve.${this.repo}.findById(`;
    const found = `await ${find}${id})`;
    const err = `${A}Errors.NOT_FOUND.err(`;
    return `  protected async load({ ${id} }: Input) {
${fit(
  `    const ${key} = ${found};`,
  `    const ${key} =\n      ${found};`,
  `    const ${key} =\n      await ${find}\n        ${id},\n      );`,
)}
${fit(
  `    return ${key} ? ok({ ${key} }) : ${err}{ ${id} });`,
  `    return ${key}\n      ? ok({ ${key} })\n      : ${err}{ ${id} });`,
  `    return ${key}\n      ? ok({ ${key} })\n      : ${err}{\n          ${id},\n        });`,
)}
  }`;
  }

  private getBody(): string {
    return `${this.loadById()}

${fit(
  `  protected async execute(_input: Input, { ${this.key} }: Loaded) {`,
  `  protected async execute(\n    _input: Input,\n    { ${this.key} }: Loaded,\n  ) {`,
)}
    return ok(${this.key}.view());
  }`;
  }

  private updateBody(): string {
    const key = this.key;
    return `${this.loadById()}

  protected async execute(
    _input: Input,
    { ${key} }: Loaded,
    uow: UnitOfWork,
    _caller: Caller<Identified>,
  ) {
    // TODO: операция домена над ${key}, например:
    //   const res = ${key}.complete(this.now());
    //   if (!res.ok) return res;
${this.register(key)}
    return ok({});
  }`;
  }

  /** У списка теста нет: выборка — TODO, своего сценария у заготовки нет. */
  implementationTest(): string | undefined {
    if (this.c.as === 'list') return undefined;
    return this.c.as === 'create' ? this.createTest() : this.notFoundTest();
  }

  /** Импорты теста: фейк порта репозитория агрегата. */
  private repoTestImports(
    test: string,
    domain: string[],
    check: string,
  ): string {
    const c = this.c;
    return sortImports([
      `import { ${test} } from 'bun:test';`,
      namedImport(sortNames([...domain, this.moduleDef]), c.domain),
      "import { type InputOf, UserCaller } from 'dmg-core';",
      "import { ModuleFacades, Trace } from 'dmg-core/app';",
      `import { ${check} } from 'dmg-core/testing';`,
      `import { ${c.agg}RepoFake } from '../${c.a}.repo.fake';`,
      `import type { ${c.deps} } from '../../${c.m}.module';`,
      `import { ${c.className} } from './${c.base}';`,
    ]);
  }

  /**
   * Вход UC в тесте — константа с типом входа контракта: новое поле входа
   * tsc показывает здесь, а не ошибкой схемы в рантайме (\`handle\` берёт
   * \`unknown\`).
   */
  private inputConst(...fields: string[]): string {
    const head = `const input: InputOf<typeof ${this.c.defName}> =`;
    return fields.length === 0
      ? fit(`${head} {};`, `${head}\n  {};`)
      : list('', `${head} {`, fields, '};', { space: true });
  }

  /** Резолвер с фейком порта репозитория — до каждого теста. */
  private get repoSetup(): string {
    const c = this.c;
    return `const user = new UserCaller({ uuid: crypto.randomUUID() });
const trace = Trace.fromRequest({ requestId: 'r-1' });

let repo: ${c.agg}RepoFake;
let uc: ${c.className};
beforeEach(() => {
  repo = new ${c.agg}RepoFake();
  // Остальные зависимости модуля — по мере надобности операции.
  const deps: Partial<${c.deps}> = {
    app: testAppContext().app,
    facades: new ModuleFacades(),
    ${this.repo}: repo,
  };
${this.newImpl('  ', 'uc = ')}
});`;
  }

  private createTest(): string {
    const c = this.c;
    return `${this.repoTestImports(
      'beforeEach, describe, expect, it',
      [`type ${c.defName}`],
      'expectOk, testAppContext',
    )}

${this.inputConst()}
${this.repoSetup}

describe('${c.className}', () => {
  it('создаёт агрегат и сохраняет его', async () => {
    const out = expectOk(await uc.handle(input, user, trace));
    expect(repo.saved).toHaveLength(1);
${list('    ', 'expect(', [`repo.restored(out.${this.idField})`], ').toBeDefined();')}
  });
});
`;
  }

  /**
   * Один сценарий — собственная ошибка \`load\`; успех пишется вместе с
   * операцией домена, которой в заготовке нет (TODO в \`execute\`), у чтения —
   * с правом и составом выхода. Чтение не пишет по типу Def (MAN-14).
   */
  private notFoundTest(): string {
    const c = this.c;
    const code = `${toUpperSnake(c.a)}_NOT_FOUND`;
    return `${this.repoTestImports(
      'beforeEach, describe, expect, it',
      [`type ${c.defName}`],
      'expectErr, testAppContext',
    )}

const ID = '0b6f2c1e-8a4d-4f3b-9c2e-1d5a7b9e3f10';
${this.inputConst(`${this.idField}: ID`)}
${this.repoSetup}

describe('${c.className}', () => {
  it('нет агрегата — ${code}${this.reads ? '' : ', ничего не записано'}', async () => {
    const res = await uc.handle(input, user, trace);
${list('    ', 'const error = expectErr(', ['res', `'${code}'`], ');')}
    expect(error.payload).toEqual(input);${this.reads ? '' : '\n    expect(repo.saved).toEqual([]);'}
  });
});
`;
  }
}

/**
 * ER: `EventReactionDef` и реализация на `ReactionFromDef`. С `--calls` —
 * `calls` в Def и `this.call` чужого UC в `react` (D-43): вход — константа с
 * типом входа UC (недостающие поля показывает tsc), `Err` вызова
 * возвращается (ERR-06).
 */
class ReactionTemplate extends OperationTemplate {
  readonly list = 'reactions';

  contract(): string {
    const c = this.c;
    const A = c.agg;
    const body = (pad: string) =>
      [
        `${pad}name: '${toCamel(c.name)}',`,
        `${pad}label: 'TODO: название реакции',`,
        `${pad}description: 'TODO: на что и как реагирует',`,
        `${pad}// \`created\` публикует UC создания, иначе реакция висит без`,
        `${pad}// издателя (MAN-06): gen uc ${c.m}.${c.a} create`,
        `${pad}on: [${A}Events.created],`,
        `${pad}touches: [${A}ArDef],`,
        ...(c.calls.length === 0
          ? []
          : [
              list(
                pad,
                'calls: [',
                c.calls.map((x) => x.defName),
                '],',
              ),
            ]),
        `${pad}// События реакции — в события агрегата и сюда; объявленное событие`,
        `${pad}// должен кто-то публиковать (MAN-06).`,
        `${pad}emits: [],`,
      ].join('\n');
    const imports = sortImports([
      "import { EventReactionDef } from 'dmg-core';",
      `import { ${A}ArDef } from '../${c.a}.ar';`,
      `import { ${A}Events } from '../${c.a}.events';`,
      ...c.calls.map((x) => namedImport([x.defName], x.fromContract)),
    ]);
    return `${imports}

${defineObject(c.defName, 'EventReactionDef.define', body)}
`;
  }

  implementation(): string {
    if (this.c.calls.length === 0) {
      return `${this.implementationImports("import { ReactionFromDef } from 'dmg-core/app';")}

${this.classHeader('ReactionFromDef')}
${this.constructorBlock}

  protected async react() {
    // TODO: операция домена и uow.register
    return ok();
  }
}
`;
    }
    return this.callingImplementation();
  }

  /** Реализация с вызовами чужих UC: параметры `react` — все четыре. */
  private callingImplementation(): string {
    const c = this.c;
    const imports = sortImports([
      namedImport(sortNames([c.defName, `type ${this.moduleDef}`]), c.domain),
      "import { type InputOf, ok, type SystemCaller, type Trace } from 'dmg-core';",
      "import {\n  type ReactionEnvelopeOf,\n  ReactionFromDef,\n  type UnitOfWork,\n} from 'dmg-core/app';",
      `import type { ${c.deps} } from '../../${c.m}.module';`,
      ...c.calls.map((x) => namedImport([x.defName], x.fromImplementation)),
    ]);
    const calls = c.calls.map((x) => {
      const v = toCamel(x.uc);
      const input = `${v}Input`;
      return [
        fit(
          `    const ${input}: InputOf<typeof ${x.defName}> = {};`,
          `    const ${input}: InputOf<typeof ${x.defName}> =\n      {};`,
          `    const ${input}: InputOf<\n      typeof ${x.defName}\n    > = {};`,
        ),
        list(
          '    ',
          `const ${v} = await this.call(`,
          [x.defName, input, 'caller', 'trace'],
          ');',
        ),
        fit(
          `    if (!${v}.ok) return ${v};`,
          `    if (!${v}.ok)\n      return ${v};`,
        ),
      ].join('\n');
    });
    return `${imports}

${this.classHeader('ReactionFromDef')}
${this.constructorBlock}

  protected async react(
${fit(
  `    _event: ReactionEnvelopeOf<typeof ${c.defName}>,`,
  `    _event: ReactionEnvelopeOf<\n      typeof ${c.defName}\n    >,`,
)}
    _uow: UnitOfWork,
    caller: SystemCaller,
    trace: Trace,
  ) {
    // TODO: вход вызова — из события (event.payload; сними «_» у параметра)
${calls.join('\n')}
    // TODO: операция домена по ответу и uow.register (сними «_» у uow)
    return ok();
  }
}
`;
  }

  /** Теста нет: \`react\` — TODO, своего сценария у заготовки нет. */
  implementationTest(): undefined {
    return undefined;
  }
}

/** Job: `JobDef` и реализация на `JobFromDef`. */
class JobTemplate extends OperationTemplate {
  readonly list = 'jobs';

  contract(): string {
    const c = this.c;
    const { constant, schedule } = scheduleOf(c.schedule, toUpperSnake(c.name));
    const body = (pad: string) =>
      [
        `${pad}name: '${toCamel(c.name)}',`,
        `${pad}label: 'TODO: название задания',`,
        `${pad}description: 'TODO: что делает задание',`,
        list(pad, 'schedule: {', schedule(pad), '},', { space: true }),
        `${pad}scans: [${c.agg}ArDef],`,
        `${pad}// События задания — в события агрегата и сюда; объявленное событие`,
        `${pad}// должен кто-то публиковать (MAN-06).`,
        `${pad}emits: [],`,
      ].join('\n');
    return `import { JobDef } from 'dmg-core';
import { ${c.agg}ArDef } from '../${c.a}.ar';

${constantLine(constant)}

${defineObject(c.defName, 'JobDef.define', body)}
`;
  }

  implementation(): string {
    return `${this.implementationImports(
      "import { JobFromDef, type JobReport, type JobRun } from 'dmg-core/app';",
    )}

${this.classHeader('JobFromDef')}
${this.constructorBlock}

  protected async run(job: JobRun): Promise<JobReport> {
    // TODO: загрузить записи и пройти их через job.forEach
    return job.forEach([], async () => ok());
  }
}
`;
  }

  /** Теста нет: \`run\` — TODO, своего сценария у заготовки нет. */
  implementationTest(): undefined {
    return undefined;
  }
}

/** Экспортируемая константа заготовки: то, что автор меняет первым. */
interface Constant {
  readonly name: string;
  readonly value: string;
  /** Значение — выражение: biome переносит его за `=`; литерал не переносит */
  readonly expression: boolean;
}

/** Строка константы в форме biome. */
function constantLine({ name, value, expression }: Constant): string {
  const line = `export const ${name} = ${value};`;
  return expression ? fit(line, `export const ${name} =\n  ${value};`) : line;
}

/**
 * Поле объекта в столбике `list` (отступ `pad + 2`): не влезает — значение
 * на следующей строке с отступом `pad + 4`, как у biome.
 */
function field(pad: string, key: string, value: string): string {
  return `${pad}  ${key}: ${value},`.length <= LINE_WIDTH
    ? `${key}: ${value}`
    : `${key}:\n${pad}    ${value}`;
}

/**
 * Расписание заготовки по виду: константа (час или интервал) и поля
 * `schedule` по отступу объекта. `interval` — раз в сутки; `runAtStart` —
 * первый прогон при первом старте (без истории), не ждать суток.
 */
function scheduleOf(
  kind: ScheduleKind,
  prefix: string,
): { constant: Constant; schedule: (pad: string) => string[] } {
  const hour = `${prefix}_HOUR`;
  const at: Constant = { name: hour, value: '3', expression: false };
  switch (kind) {
    case 'dailyAt':
      return {
        constant: at,
        schedule: () => ["kind: 'dailyAt'", `hour: ${hour}`, 'minute: 0'],
      };
    case 'interval': {
      const name = `${prefix}_INTERVAL_MS`;
      return {
        constant: { name, value: '24 * 60 * 60 * 1000', expression: true },
        schedule: (pad) => [
          "kind: 'interval'",
          field(pad, 'intervalMs', name),
          'runAtStart: true',
        ],
      };
    }
    case 'weeklyAt':
      return {
        constant: at,
        schedule: () => [
          "kind: 'weeklyAt'",
          'weekday: 1',
          `hour: ${hour}`,
          'minute: 0',
        ],
      };
    case 'monthlyAt':
      return {
        constant: at,
        schedule: () => [
          "kind: 'monthlyAt'",
          'day: 1',
          `hour: ${hour}`,
          'minute: 0',
        ],
      };
  }
}

/** Шаблон операции по виду CLI. */
const TEMPLATES: Record<OpKind, new (c: Ctx) => OperationTemplate> = {
  uc: UseCaseTemplate,
  er: ReactionTemplate,
  job: JobTemplate,
};

/**
 * Подсказка MAN-06: пока ни один UC агрегата не издаёт `created`, arch-check
 * красный. Издателя видно по событию в Def; имя файла не говорит о нём —
 * `create-report --as get` ничего не создаёт.
 */
function createNotes(args: GenArgs, kind: OpKind): string[] {
  const { module: m, aggregate: a = '', as } = args;
  const listensCreated = kind === 'er' || (kind === 'uc' && as !== 'create');
  if (!listensCreated) return [];
  const dir = join(args.layout.domainDir(m), a, 'uc');
  const files = existsSync(dir) ? readdirSync(dir) : [];
  // Граница слова: `createdBatch` — другое событие.
  const created = new RegExp(`\\b${toPascal(a)}Events\\.created\\b`);
  const hasCreate = files.some(
    (f) =>
      f.endsWith('.uc.ts') && created.test(readFileSync(join(dir, f), 'utf8')),
  );
  return hasCreate ? [] : [createdNote(m, a)];
}

/**
 * Адрес UC для раннера каркаса: модуль и имя операции из Def (camelCase),
 * без агрегата — `gen uc notes.note create` → `call notes.create`.
 */
function callNotes(args: GenArgs, kind: OpKind): string[] {
  if (kind !== 'uc') return [];
  return [`Вызов: call ${args.module}.${toCamel(args.name ?? '')}`];
}

/** Что создаёт заготовка — первая подсказка `gen uc` */
const TEMPLATE_TEXT: Record<UcTemplate, string> = {
  create: 'команда, создаёт агрегат',
  update: 'команда над существующим агрегатом',
  get: 'чтение одного по id',
  list: 'чтение списка',
};

/** Подсказка: какая заготовка выбрана и как взять другую. */
function templateNote(as: UcTemplate): string {
  const others = UC_TEMPLATES.filter((t) => t !== as).join('|');
  return `Заготовка: ${as} — ${TEMPLATE_TEXT[as]}; другая — --as ${others}`;
}

/** Подсказка: выборку списка добавляет автор, до неё ответ пуст. */
const listNote = (args: GenArgs): string => {
  const { module: m, aggregate: a = '' } = args;
  const port = join(args.layout.backendDir(m), a, `${a}.repo.ts`);
  return `Список пока пуст: выборка — свой метод find* в порту ${port}, в json-repo и фейке (node_modules/dmg-core/docs/reference/repo-contract.md)`;
};

/** Подсказка: наружу модуля Def отдаёт автор — `contract.ts` генератор не правит. */
const contractNote = (path: string, defName: string, from: string): string =>
  `Зовут извне модуля — экран, транспорт, другой модуль (D-45) — добавь в ${path} и поставь по порядку (bun run format): export { ${defName} } from '${from}';`;

/**
 * Тест UC — на фейке порта \`<a>/<a>.repo.fake.ts\`. Агрегат от старой версии
 * \`gen aggregate\` фейка не имеет: \`gen uc\` создаёт его сам (иначе тест
 * заготовки не компилируется) и подсказывает дописать выборки порта.
 */
function repoFake(args: GenArgs, kind: OpKind): PlannedFile[] {
  const { module: m, aggregate: a = '' } = args;
  if (kind !== 'uc') return [];
  const path = join(args.layout.backendDir(m), repoFakeRel(a));
  return existsSync(path) ? [] : [planRepoFake(args)];
}

/** Подсказка: фейк порта создан при генерации UC. */
const fakeNote = (a: string): string =>
  `Фейк порта для тестов UC создан: ${repoFakeRel(a)}; выборка порта (find*) — сценарий в queries теста json-repo и this.where в фейке, без сценария на фейке (on: 'real') — this.unanswered (D-128)`;

/** Подсказка: событие `created` публикует UC создания (MAN-06). */
export const createdNote = (m: string, a: string): string =>
  `Событие created публикует UC создания (MAN-06): dmg-core gen uc ${m}.${a} create`;

/**
 * `dependsOn` паспорта своего модуля на чужой (ARC-04): импорт его паспорта
 * из контракта и строка по маркеру — одной группой: нет маркера (модуль от
 * старой заготовки) — обе «Вставь вручную», импорт не висит без строки.
 */
function dependsOnEdits(path: string, x: Called): PlannedEdit[] {
  const group = `dependsOn:${x.module}`;
  return [
    {
      path,
      marker: '// gen:defs:imports',
      line: `import { ${x.moduleDef} } from '${x.fromModule}';`,
      group,
    },
    {
      path,
      marker: '// gen:defs:dependsOn',
      line: `    ${x.moduleDef},`,
      group,
    },
  ];
}

/** Подсказка: что нужно вызываемому UC — решение автора чужого модуля. */
const calledNote = (x: Called): string =>
  `Вызываемый UC ${x.module}.${x.uc}: ${x.defName} — в контракте модуля ${x.module} (contract.ts, D-45), 'system' — в его callers (D-43)`;

export function planOperation(args: GenArgs): GenPlan {
  const kind = args.kind as OpKind;
  const { module: m, aggregate: a = '', name = '' } = args;
  const names = kindNames(kind, name);
  const domainDir = args.layout.domainDir(m);
  const backendDir = args.layout.backendDir(m);
  const c: Ctx = {
    m,
    a,
    name,
    kind,
    deps: `${toPascal(m)}Deps`,
    agg: toPascal(a),
    className: names.className,
    defName: names.defName,
    base: names.fileName.replace(/\.ts$/, ''),
    domain: args.layout.domainImport(m, join(backendDir, a, kind)),
    schedule: args.schedule ?? 'dailyAt',
    as: args.as ?? 'update',
    calls: (args.calls ?? []).map((called) => {
      const contract = join(args.layout.domainDir(called.module), 'contract');
      // Файлы домена лежат в пакете домена: импорт — относительный и при
      // `gen.domainImport` (линт домена не пускает свой пакет по имени).
      const within = (fromDir: string) => {
        const path = relative(fromDir, contract).split(sep).join('/');
        return path.startsWith('.') ? path : `./${path}`;
      };
      return {
        module: called.module,
        uc: called.uc,
        defName: kindNames('uc', called.uc).defName,
        moduleDef: `${toPascal(called.module)}ModuleDef`,
        fromContract: within(join(domainDir, a, kind)),
        fromImplementation: `${args.layout.domainImport(called.module, join(backendDir, a, kind))}/contract`,
        fromModule: within(domainDir),
      };
    }),
  };
  const t = new TEMPLATES[kind](c);
  const fake = repoFake(args, kind);
  const test = t.implementationTest();

  const rel = join(a, kind, names.fileName);
  const relBase = `./${a}/${kind}/${c.base}`;
  const domainModule = join(domainDir, `${m}.module.ts`);
  const backendModule = join(backendDir, `${m}.module.ts`);

  const file = (
    root: string,
    ext: '' | '.test',
    content: string,
  ): PlannedFile => ({
    path: join(root, ext === '' ? rel : rel.replace(/\.ts$/, '.test.ts')),
    content,
  });

  return {
    files: [
      file(domainDir, '', t.contract()),
      file(backendDir, '', t.implementation()),
      ...(test === undefined ? [] : [file(backendDir, '.test', test)]),
      ...fake,
    ],
    edits: [
      {
        path: domainModule,
        marker: '// gen:defs:imports',
        line: `import { ${c.defName} } from '${relBase}';`,
      },
      {
        path: domainModule,
        marker: `// gen:defs:${t.list}`,
        line: `    ${c.defName},`,
      },
      {
        path: join(domainDir, 'index.ts'),
        marker: '// gen:exports',
        line: `export { ${c.defName} } from '${relBase}';`,
      },
      {
        path: backendModule,
        marker: '// gen:defs:imports',
        line: `import { ${c.className} } from '${relBase}';`,
      },
      {
        path: backendModule,
        marker: `// gen:defs:${t.list}`,
        line: fit(
          `    ${toCamel(name)}: ${c.className},`,
          `    ${toCamel(name)}:\n      ${c.className},`,
        ),
      },
      ...c.calls.flatMap((x) => dependsOnEdits(domainModule, x)),
    ],
    notes: [
      ...(kind === 'uc' ? [templateNote(c.as)] : []),
      ...(kind === 'uc' && c.as === 'list' ? [listNote(args)] : []),
      ...createNotes(args, kind),
      ...c.calls.map(calledNote),
      ...callNotes(args, kind),
      ...(kind === 'uc'
        ? [contractNote(join(domainDir, 'contract.ts'), c.defName, relBase)]
        : []),
      ...(fake.length > 0 ? [fakeNote(a)] : []),
    ],
  };
}
