import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { NameChecker } from './name-checker';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'arch-names-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function write(path: string, text = 'export {};\n'): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const def = (name: string, base: string): string =>
  `export const ${name} = ${base}.define({\n  name: 'x',\n});\n`;

/** Нарушения модуля; корень временного каталога из сообщений убран. */
const report = (...sides: string[]): string[] => reportWith('testing', sides);
const reportWith = (testing: string, sides: string[] = []): string[] =>
  new NameChecker(testing)
    .check((sides.length ? sides : ['domain', 'app']).map((s) => join(root, s)))
    .map((v) => v.format().replaceAll(`${root}/`, ''));

/** Все виды: база, файл и имя по `naming.md`. */
const KINDS = [
  ['ModuleDef', 'module', 'AddNoteModuleDef'],
  ['AggregateDef', 'ar', 'AddNoteArDef'],
  ['UseCaseDef', 'uc', 'AddNoteUcDef'],
  ['EventReactionDef', 'er', 'AddNoteErDef'],
  ['JobDef', 'job', 'AddNoteJobDef'],
  ['PolicyDef', 'policy', 'AddNotePolicy'],
  ['RulesDef', 'rules', 'AddNoteRules'],
  ['EventDef', 'events', 'AddNoteEvents'],
  ['ErrorDef', 'errors', 'AddNoteErrors'],
] as const;

describe('NameChecker — суффикс и имя Def', () => {
  it.each(KINDS)(
    '%s: свой суффикс и имя — без нарушений',
    (base, suffix, name) => {
      write(`domain/note/add-note.${suffix}.ts`, def(name, base));
      expect(report()).toEqual([]);
    },
  );

  it.each(KINDS)('%s под чужим суффиксом', (base, suffix, name) => {
    write('domain/note/add-note.state.ts', `\n${def(name, base)}`);
    expect(report()).toEqual([
      `CODE-01: domain/note/add-note.state.ts:2: ${name} — это ${base}, ожидается суффикс «.${suffix}.ts»`,
    ]);
  });

  it.each(KINDS)('%s с чужим именем', (base, suffix, name) => {
    write(`domain/note/add-note.${suffix}.ts`, def('Other', base));
    expect(report()).toEqual([
      `CODE-01: domain/note/add-note.${suffix}.ts:1: ожидается имя ${name} (у договора для других приложений — External${name}), объявлено Other: переименуй константу или файл`,
    ]);
  });

  it('файл без суффикса и файл, чьё имя лишь кончается видом', () => {
    write('domain/note/add-note.ts', def('AddNoteUcDef', 'UseCaseDef'));
    write('domain/note/add-uc.ts', def('AddUcDef', 'UseCaseDef'));
    expect(report()).toEqual([
      'CODE-01: domain/note/add-note.ts:1: AddNoteUcDef — это UseCaseDef, ожидается суффикс «.uc.ts»',
      'CODE-01: domain/note/add-uc.ts:1: AddUcDef — это UseCaseDef, ожидается суффикс «.uc.ts»',
    ]);
  });

  it('суффикс — всё после первой точки: `.uc.draft.ts` — не `.uc.ts`', () => {
    write('domain/add-note.uc.draft.ts', def('AddNoteUcDef', 'UseCaseDef'));
    expect(report()).toHaveLength(1);
  });

  it('договор для других приложений — `External` перед тем же именем', () => {
    write(
      'domain/note/uc/add-note.uc.ts',
      def('AddNoteUcDef', 'UseCaseDef') +
        def('ExternalAddNoteUcDef', 'UseCaseDef') +
        def('ExternalUcDef', 'UseCaseDef') +
        def('PublicAddNoteUcDef', 'UseCaseDef'),
    );
    expect(report()).toEqual([
      'CODE-01: domain/note/uc/add-note.uc.ts:7: ожидается имя AddNoteUcDef (у договора для других приложений — ExternalAddNoteUcDef), объявлено ExternalUcDef: переименуй константу или файл',
      'CODE-01: domain/note/uc/add-note.uc.ts:10: ожидается имя AddNoteUcDef (у договора для других приложений — ExternalAddNoteUcDef), объявлено PublicAddNoteUcDef: переименуй константу или файл',
    ]);
  });

  it('аннотация типа и перенос после `=` видны', () => {
    write(
      'domain/a.ts',
      'export const AUcDef: AnyUseCaseDef =\n  UseCaseDef.define({});\n',
    );
    write('domain/b.ts', 'export const BUcDef = UseCaseDef\n  .define({});\n');
    expect(report().map((line) => line.split(' — ')[0])).toEqual([
      'CODE-01: domain/a.ts:1: AUcDef',
      'CODE-01: domain/b.ts:1: BUcDef',
    ]);
  });

  it('не объявления вида: чужая база, комментарий, без export, тестовый код', () => {
    const text = def('AddNoteUcDef', 'UseCaseDef');
    write('domain/a.ts', def('ShopUiModuleDef', 'UiModuleDef'));
    write('domain/b.ts', `/**\n * ${text}*/\n// ${text}`);
    write('domain/c.ts', text.replace('export ', ''));
    write('domain/add-note.fixture.ts', text);
    write('domain/testing.ts', text);
    write('domain/add-note.uc.ts');
    write('domain/add-note.uc.test.ts', text);
    expect(report()).toEqual([]);
  });
});

describe('NameChecker — тестовый код (D-70)', () => {
  const text = def('FakeNoteUcDef', 'UseCaseDef');

  it('каталог `tests/` модуля не проверяется', () => {
    write('app/tests/fake-note.ts', text);
    expect(report()).toEqual([]);
  });

  it('`tests` в пути до модуля — не тестовый код', () => {
    write('tests/app/fake-note.ts', text);
    expect(report('tests/app')).toHaveLength(1);
  });

  it('вход фикстур — под именем из `ArchApp.testing`', () => {
    write('domain/fixtures.ts', text);
    expect(reportWith('fixtures')).toEqual([]);
    expect(report()).toHaveLength(1);
  });
});

describe('NameChecker — место теста', () => {
  const away = (test: string, file: string): string =>
    `CODE-01: ${test}: тест не рядом со своим файлом — ${file}`;

  it('файл в другом каталоге модуля, в том числе в другом слое', () => {
    write('domain/note/uc/add-note.uc.ts');
    write('domain/note/add-note.uc.test.ts');
    write('domain/progress.dqs.ts');
    write('app/progress.dqs.test.ts');
    expect(report()).toEqual([
      away('domain/note/add-note.uc.test.ts', 'domain/note/uc/add-note.uc.ts'),
      away('app/progress.dqs.test.ts', 'domain/progress.dqs.ts'),
    ]);
  });

  it('файл в двух местах — названы оба', () => {
    write('domain/note/uc/add-note.uc.ts');
    write('app/note/uc/add-note.uc.ts');
    write('app/add-note.uc.test.ts');
    expect(report()).toEqual([
      away(
        'app/add-note.uc.test.ts',
        'domain/note/uc/add-note.uc.ts, app/note/uc/add-note.uc.ts',
      ),
    ]);
  });

  it('грань теста: свой файл — без последнего слова', () => {
    write('domain/note/note.ar.ts');
    write('domain/note/note.ar.pause.test.ts');
    write('domain/note.ar.pause.test.ts');
    expect(report()).toEqual([
      away('domain/note.ar.pause.test.ts', 'domain/note/note.ar.ts'),
    ]);
  });

  it('рядом, хотя файл с тем же именем есть и в другом слое', () => {
    for (const side of ['domain', 'app']) {
      write(`${side}/note/uc/add-note.uc.ts`);
      write(`${side}/note/uc/add-note.uc.test.ts`);
    }
    expect(report()).toEqual([]);
  });

  it('тест темы без своего файла законен', () => {
    write('domain/note/other/note.ts');
    // `note.input` — тема агрегата: одно слово `note.ts` файл не называет.
    write('domain/note/note.input.test.ts');
    write('app/note/uc/manage-note.uc.test.ts');
    expect(report()).toEqual([]);
  });

  it('имя из одного слова — роль или тема, в других каталогах не ищется', () => {
    write('domain/contract.ts');
    write('app/contract.test.ts');
    expect(report()).toEqual([]);
  });

  it('имя из нескольких слов без вида ищется, и с гранью', () => {
    write('domain/note/note-words.ts');
    write('domain/note-words.test.ts');
    write('domain/note-words.long.test.ts');
    expect(report()).toEqual([
      away('domain/note-words.long.test.ts', 'domain/note/note-words.ts'),
      away('domain/note-words.test.ts', 'domain/note/note-words.ts'),
    ]);
  });

  it('фикстура — не свой файл теста', () => {
    write('domain/note/deep/note.fixture.ts');
    write('domain/note/note.fixture.test.ts');
    expect(report()).toEqual([]);
  });
});

it('один каталог на оба слоя — нарушение названо раз', () => {
  write('domain/note/add-note.ts', def('AddNoteUcDef', 'UseCaseDef'));
  expect(report('domain', 'domain')).toHaveLength(1);
});
