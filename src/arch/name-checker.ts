import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { toPascal } from '../gen/naming';
import { SourceScan } from './source-scan';
import { Violation } from './violation';

/** База Def → суффикс файла и окончание имени константы (`naming.md` §1, §4). */
const KINDS: ReadonlyMap<string, readonly [suffix: string, ending: string]> =
  new Map([
    ['ModuleDef', ['module', 'ModuleDef']],
    ['AggregateDef', ['ar', 'ArDef']],
    ['UseCaseDef', ['uc', 'UcDef']],
    ['EventReactionDef', ['er', 'ErDef']],
    ['JobDef', ['job', 'JobDef']],
    ['PolicyDef', ['policy', 'Policy']],
    ['RulesDef', ['rules', 'Rules']],
    ['EventDef', ['events', 'Events']],
    ['ErrorDef', ['errors', 'Errors']],
  ]);

/** Договор модуля для других приложений — рядом с основным Def. */
const EXTERNAL = 'External';

/** Объявление с начала строки; комментарий без `*` и шаблонную строку не отличает. */
const DECLARED =
  /^export const (\w+)(?:\s*:[^=]+?)?\s*=\s*(\w+)\s*\.define\b/gm;

type ModuleFile = {
  readonly path: string;
  /** Путь от каталога модуля. */
  readonly file: string;
  readonly dir: string;
  readonly base: string;
};

/**
 * Имена файлов модуля по `naming.md` (CODE-01): Def в файле со своим
 * суффиксом, имя `<Имя><Вид>` от имени файла, тест рядом со своим файлом.
 * Вид читается из текста без парсера; слепые пятна — в `rules.md`.
 * @see src/arch/name-checker.test.ts
 */
export class NameChecker {
  private readonly scan = new SourceScan();

  /** `testing` — имя входа фикстур модуля (`ArchApp.testing`, D-70). */
  constructor(private readonly testing: string) {}

  /** `sides` — каталоги модуля: домен и пакет реализации; повтор — раз. */
  check(sides: readonly string[]): Violation[] {
    const files = [...new Set(sides)].flatMap((side) =>
      this.scan.files(side).map((file) => ({
        path: join(side, file),
        file,
        dir: join(side, posix.dirname(file)),
        base: posix.basename(file),
      })),
    );
    const code = files.filter((f) => !this.scan.isTest(f.file, this.testing));
    const tests = files.filter((f) => f.base.endsWith('.test.ts'));
    return [
      ...code.flatMap((file) => this.checkDefs(file)),
      ...tests.flatMap((test) => this.checkPlace(test, code)),
    ].map((message) => new Violation('CODE-01', message));
  }

  private checkDefs({ path, base }: ModuleFile): string[] {
    const [name = '', ...rest] = base.replace(/\.ts$/, '').split('.');
    const text = readFileSync(path, 'utf8');
    return [...text.matchAll(DECLARED)].flatMap((found) => {
      const [, declared = '', of = ''] = found;
      const kind = KINDS.get(of);
      if (kind === undefined) return [];
      const [suffix, ending] = kind;
      const at = `${path}:${text.slice(0, found.index).split('\n').length}`;
      if (rest.join('.') !== suffix) {
        return [
          `${at}: ${declared} — это ${of}, ожидается суффикс «.${suffix}.ts»`,
        ];
      }
      const expected = `${toPascal(name)}${ending}`;
      if (declared === expected || declared === EXTERNAL + expected) return [];
      return [
        `${at}: ожидается имя ${expected} (у договора для других приложений — ${EXTERNAL}${expected}), объявлено ${declared}: переименуй константу или файл`,
      ];
    });
  }

  /**
   * Свой файл теста — `<файл>.ts`, а у теста грани — без последнего слова.
   * Нет его в модуле — это тест темы, он законен. Имя из одного слова
   * (`contract`, `note`) — роль или тема: в других каталогах не ищется.
   */
  private checkPlace(test: ModuleFile, code: readonly ModuleFile[]): string[] {
    const name = test.base.replace(/\.test\.ts$/, '');
    const own = [name, name.replace(/\.[^.]+$/, '')];
    const found = code.filter((f) => own.some((n) => f.base === `${n}.ts`));
    if (found.some((f) => f.dir === test.dir)) return [];
    const away = found.filter((f) => /[-.]/.test(f.base.replace(/\.ts$/, '')));
    if (away.length === 0) return [];
    const places = away.map((f) => f.path).join(', ');
    return [`${test.path}: тест не рядом со своим файлом — ${places}`];
  }
}
