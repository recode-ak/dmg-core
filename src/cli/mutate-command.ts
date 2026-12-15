import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { DocsResult } from './docs-command.types';
import {
  changedLines,
  type Mutant,
  mutantsOf,
  relatedTests,
} from './mutate/mutants';

/** Итог `git <args>`: код выхода и stdout */
export type GitResult = { readonly code: number; readonly out: string };

/** Запуск внешних команд: подменяется в тестах */
export type MutateRunner = {
  /** `git <args>` в корне проекта */
  git(args: readonly string[]): GitResult;
  /** Каталог прогона — копия проекта, где правятся мутанты */
  prepare(root: string, files: readonly string[]): string;
  /** Снять каталог прогона */
  cleanup(dir: string): void;
  /** `bun test` по файлам в каталоге прогона: прошли ли тесты */
  test(dir: string, files: readonly string[]): boolean | Promise<boolean>;
  /** `tsc --noEmit` в каталоге прогона; `undefined` — `tsc` в проекте нет */
  typecheck(dir: string): boolean | undefined | Promise<boolean | undefined>;
  /** Остановить идущий процесс — по сигналу, до выхода */
  stop?(): void;
};

/** Время и дата: подменяются в тестах */
export type MutateClock = { now(): number; today(): string };

type Outcome = 'убит' | 'выжил' | 'отсеян типами';
type Row = Mutant & {
  readonly file: string;
  readonly line: number;
  readonly outcome: Outcome;
};
type Args = ReturnType<typeof MutateCommand.parse>;

/** Ошибка состояния репо: сообщение — пользователю, код 1 */
class MutateError extends Error {}

/** Код: `.ts`, `.tsx`, `.mts`, `.cts` — без тестов и объявлений типов */
const CODE = /(?<!\.test|\.d)\.[cm]?tsx?$/;
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

const REPORT_HEAD = [
  '# Мутации',
  '',
  'Строки дописывает `dmg-core mutate --report`; «Ложных» и «Пробелы» — исполнитель при сдаче фазы. Работа с этим файлом при закрытии подаёт платформе заявку «к сведению» (D-143).',
  '',
  '| Дата | Коммит | База | Мутантов | Убито | Выжило | Отсеяно типами | Ложных | Пробелы | Время, с | dmg-core |',
  '|---|---|---|---|---|---|---|---|---|---|---|',
].join('\n');

/**
 * Запуск через процессы ОС. Мутанты правятся в копии проекта во временном
 * каталоге (файлы `git ls-files`, каталоги `node_modules` — ссылками):
 * рабочее дерево не трогается, прерванный прогон оставляет только копию.
 * Тесты и `tsc` — асинхронно: сигнал доходит до обработчика, `stop` снимает
 * идущий процесс.
 */
export class ProcessRunner implements MutateRunner {
  private current: Bun.Subprocess | undefined;

  constructor(private readonly cwd: string) {}

  git(args: readonly string[]): GitResult {
    const proc = Bun.spawnSync(['git', ...args], {
      cwd: this.cwd,
      stdin: 'ignore',
    });
    return { code: proc.exitCode ?? 1, out: proc.stdout.toString() };
  }

  prepare(root: string, files: readonly string[]): string {
    const dir = mkdtempSync(join(tmpdir(), 'dmg-mutate-'));
    for (const file of files) {
      if (!existsSync(join(root, file))) continue;
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      copyFileSync(join(root, file), join(dir, file));
    }
    for (const modules of ProcessRunner.nodeModules(root, '')) {
      mkdirSync(dirname(join(dir, modules)), { recursive: true });
      symlinkSync(join(root, modules), join(dir, modules));
    }
    return dir;
  }

  cleanup(dir: string): void {
    rmSync(dir, { recursive: true });
  }

  async test(dir: string, files: readonly string[]): Promise<boolean> {
    const paths = files.map((f) => `./${f}`);
    return (await this.spawn(dir, ['bun', 'test', ...paths])) === 0;
  }

  async typecheck(dir: string): Promise<boolean | undefined> {
    const tsc = join(dir, 'node_modules/.bin/tsc');
    if (!existsSync(tsc)) return undefined;
    return (await this.spawn(dir, [tsc, '--noEmit'])) === 0;
  }

  stop(): void {
    this.current?.kill();
  }

  private async spawn(cwd: string, cmd: string[]): Promise<number> {
    this.current = Bun.spawn(cmd, {
      cwd,
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'ignore',
      timeout: 300_000,
    });
    try {
      return await this.current.exited;
    } finally {
      this.current = undefined;
    }
  }

  /** Каталоги `node_modules` проекта от корня; внутрь них и `.git` — не спускаемся */
  private static nodeModules(root: string, at: string): string[] {
    const found: string[] = [];
    for (const entry of readdirSync(join(root, at), { withFileTypes: true })) {
      // Скрытые (`.git`, `.cache`) — без своих `node_modules`.
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const path = join(at, entry.name);
      if (entry.name === 'node_modules') found.push(path);
      else found.push(...ProcessRunner.nodeModules(root, path));
    }
    return found;
  }
}

/**
 * Команда `dmg-core mutate [--base <ref>] [--all] [--report <файл>]
 * [--strict] [--tests <тест>]… [<файл>…]` (D-143): мутации изменённых строк
 * против `--base` (умолчание `main`; рабочее дерево включено), с `--all` —
 * всех строк файлов. Файлов нет — изменённые файлы кода вне тестов
 * (`.ts`, `.tsx`, `.mts`, `.cts`; удалённые — нет). Прогон — в копии
 * проекта: сначала связанные тесты (`relatedTests` и `--tests`) и `tsc` без
 * мутаций — красные тесты исключают файл, красный `tsc` выключает отсев;
 * затем на мутант — `bun test`, выживший — `tsc --noEmit`: не собирается —
 * отсеян типами. Нет базы или не git — отказ, код 1. `--report` — строка в
 * файл отчёта работы (нет — заводится с шапкой). `--strict` — не ok при
 * выживших.
 * @see src/cli/main-mutate.test.ts
 */
export class MutateCommand {
  private readonly runner: MutateRunner;
  private readonly clock: MutateClock;

  constructor(
    private readonly cwd: string,
    private readonly version: string,
    runner?: MutateRunner,
    clock?: MutateClock,
  ) {
    this.runner = runner ?? new ProcessRunner(cwd);
    this.clock = clock ?? {
      now: () => performance.now(),
      today: () => new Date().toISOString().slice(0, 10),
    };
  }

  async run(argv: readonly string[]): Promise<DocsResult> {
    let args: Args;
    try {
      args = MutateCommand.parse(argv);
    } catch (error) {
      return { ok: false, usage: true, messages: [(error as Error).message] };
    }
    try {
      return await this.report(args);
    } catch (error) {
      if (error instanceof MutateError) {
        return { ok: false, messages: [error.message] };
      }
      throw error;
    }
  }

  private async report(args: Args): Promise<DocsResult> {
    const root = this.git(['rev-parse', '--show-toplevel'], () => {
      throw new MutateError(
        `dmg-core mutate: ${this.cwd} — не репозиторий git`,
      );
    }).trim();
    this.git(
      ['rev-parse', '--verify', '--quiet', `${args.base}^{commit}`],
      () => {
        throw new MutateError(
          `dmg-core mutate: нет базы «${args.base}» — назови её: --base <ветка или коммит>`,
        );
      },
    );
    const started = this.clock.now();
    const done = await this.mutate(root, args);
    const { rows } = done;
    const seconds = ((this.clock.now() - started) / 1000).toFixed(1);
    const count = (o: Outcome) =>
      rows.filter(({ outcome }) => outcome === o).length;
    const survived = rows.filter(({ outcome }) => outcome === 'выжил');
    const scope = args.all
      ? 'все строки файлов'
      : `изменённые строки против ${args.base}`;
    const out = [
      `## Мутации: ${scope}`,
      '',
      `Мутантов — ${rows.length}: убито ${count('убит')}, выжило ${survived.length}, отсеяно типами ${count('отсеян типами')}; ${seconds} с.`,
      ...(done.typed === 'нет tsc'
        ? ['Проверка типов не шла: нет `tsc` в проекте.']
        : []),
      ...(done.typed === 'красный'
        ? ['Проверка типов не шла: `tsc` красный до мутаций.']
        : []),
      ...done.untested.map(
        (file) => `- ${file} — нет связанных тестов (\`--tests\`)`,
      ),
      ...done.red.map(
        (file) => `- ${file} — тесты красные до мутаций: файл пропущен`,
      ),
    ];
    if (survived.length > 0) {
      out.push(
        '',
        '| Место | Замена | Строка мутанта | По делу или шум |',
        '|---|---|---|---|',
      );
      for (const { file, line, change, text } of survived) {
        const cell = (s: string) => s.replaceAll('|', '\\|');
        out.push(
          `| ${file}:${line} | ${cell(change)} | \`${cell(text.trim())}\` | |`,
        );
      }
    }
    if (args.report !== undefined) {
      const commit = this.git(
        ['rev-parse', '--short', 'HEAD'],
        () => '',
      ).trim();
      const base = args.all ? 'все строки' : args.base;
      const row = `| ${this.clock.today()} | ${commit} | ${base} | ${rows.length} | ${count('убит')} | ${survived.length} | ${count('отсеян типами')} |  |  | ${seconds} | ${this.version} |`;
      MutateCommand.append(join(root, args.report), row);
      out.push('', `Строка отчёта — ${args.report}`);
    }
    const ok = !(args.strict && survived.length > 0);
    return { ok, out, messages: [] };
  }

  private async mutate(root: string, args: Args) {
    const listed = this.lines([
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
    ]);
    const files =
      args.files.length > 0
        ? args.files.map((f) => relative(root, resolve(this.cwd, f)))
        : this.lines([
            'diff',
            '--name-only',
            '--diff-filter=d',
            args.base,
          ]).filter((f) => CODE.test(f));
    const rows: Row[] = [];
    const untested: string[] = [];
    const red: string[] = [];
    // `tsc` без мутаций — один раз, на первом выжившем.
    let typed: 'да' | 'нет tsc' | 'красный' | undefined;
    const dir = this.runner.prepare(root, listed);
    const onSignal = () => {
      this.runner.stop?.();
      this.runner.cleanup(dir);
      process.exit(130);
    };
    for (const signal of SIGNALS) process.on(signal, onSignal);
    try {
      for (const file of files) {
        const tests = [...relatedTests(file, listed), ...args.tests];
        if (tests.length === 0) {
          untested.push(file);
          continue;
        }
        if (!(await this.runner.test(dir, tests))) {
          red.push(file);
          continue;
        }
        const path = join(dir, file);
        const text = readFileSync(path, 'utf8');
        const source = text.split('\n');
        const lines = args.all
          ? source.map((_, i) => i + 1)
          : changedLines(
              this.git(['diff', '-U0', args.base, '--', file], () => ''),
            );
        try {
          for (const line of lines) {
            for (const mutant of mutantsOf(source[line - 1] ?? '')) {
              const mutated = [...source];
              mutated[line - 1] = mutant.text;
              writeFileSync(path, mutated.join('\n'));
              let outcome: Outcome = 'убит';
              if (await this.runner.test(dir, tests)) {
                if (typed === undefined) {
                  writeFileSync(path, text);
                  const base = await this.runner.typecheck(dir);
                  typed =
                    base === undefined ? 'нет tsc' : base ? 'да' : 'красный';
                  writeFileSync(path, mutated.join('\n'));
                }
                const builds =
                  typed === 'да' ? await this.runner.typecheck(dir) : true;
                outcome = builds === false ? 'отсеян типами' : 'выжил';
              }
              rows.push({ ...mutant, file, line, outcome });
            }
          }
        } finally {
          writeFileSync(path, text);
        }
      }
    } finally {
      for (const signal of SIGNALS) process.off(signal, onSignal);
      this.runner.cleanup(dir);
    }
    return { rows, untested, red, typed };
  }

  /** stdout `git`; код не 0 — `fail` */
  private git(args: readonly string[], fail: () => string): string {
    const { code, out } = this.runner.git(args);
    return code === 0 ? out : fail();
  }

  private lines(args: readonly string[]): string[] {
    return this.git(args, () => {
      throw new MutateError(`dmg-core mutate: git ${args.join(' ')} — ошибка`);
    })
      .split('\n')
      .filter(Boolean);
  }

  static parse(argv: readonly string[]) {
    const { values, positionals } = parseArgs({
      args: [...argv],
      options: {
        base: { type: 'string', default: 'main' },
        all: { type: 'boolean', default: false },
        report: { type: 'string' },
        strict: { type: 'boolean', default: false },
        tests: { type: 'string', multiple: true, default: [] },
      },
      allowPositionals: true,
    });
    return { ...values, files: positionals };
  }

  /** Строка в конец файла отчёта; нет файла — с шапкой */
  private static append(path: string, row: string): void {
    const head = existsSync(path)
      ? readFileSync(path, 'utf8').trimEnd()
      : REPORT_HEAD;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${head}\n${row}\n`);
  }
}
