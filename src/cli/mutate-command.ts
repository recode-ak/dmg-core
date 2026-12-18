import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import type { DocsResult } from './docs-command.types';
import { ImportGraph } from './mutate/import-graph';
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
  prepare(root: string): string;
  /** Снять каталог прогона */
  cleanup(dir: string): void;
  /** `bun test` по файлам в каталоге прогона: прошли ли тесты */
  test(dir: string, files: readonly string[]): boolean | Promise<boolean>;
  /** `tsc --noEmit` в каталоге проекта внутри прогона; `undefined` — `tsc` в проекте нет */
  typecheck(dir: string): boolean | undefined | Promise<boolean | undefined>;
  /** Абсолютные пути импортов абсолютного файла (реальные); не разобран — пусто */
  imports(file: string): readonly string[];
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
/** Файл теста: `.test.ts`, `.test.tsx`, `.test.mts`, `.test.cts` */
const TEST = /\.test\.[cm]?tsx?$/;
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
 * Запуск через процессы ОС. Мутанты правятся в копии репо во временном
 * каталоге (`dmg-mutate-<pid>-…`): всё дерево, кроме `.git`, — и
 * неотслеживаемое, что читают тесты; ссылки — ссылками; в каталогах
 * `node_modules` пакеты — ссылками на оригинал, а ссылки на пакеты самого репо
 * (workspaces) — на их копию. Рабочее дерево не трогается; копии прогонов,
 * чей процесс умер (`kill -9`), снимает следующий прогон. Тесты и `tsc` —
 * асинхронно: сигнал доходит до обработчика, `stop` снимает идущий процесс.
 */
export class ProcessRunner implements MutateRunner {
  private current: Bun.Subprocess | undefined;
  /** Копия последнего `prepare`: до неё `typecheck` ищет `tsc` вверх */
  private copy: string | undefined;

  /** `temp` — где класть копии (умолчание — временный каталог ОС) */
  constructor(
    private readonly cwd: string,
    private readonly temp: string = tmpdir(),
  ) {}

  git(args: readonly string[]): GitResult {
    const proc = Bun.spawnSync(['git', ...args], {
      cwd: this.cwd,
      stdin: 'ignore',
    });
    return { code: proc.exitCode ?? 1, out: proc.stdout.toString() };
  }

  prepare(root: string): string {
    this.sweep();
    this.copy = mkdtempSync(join(this.temp, `dmg-mutate-${process.pid}-`));
    try {
      ProcessRunner.tree(root, this.copy, '');
    } catch (error) {
      this.cleanup(this.copy);
      throw error;
    }
    return this.copy;
  }

  cleanup(dir: string): void {
    rmSync(dir, { recursive: true });
  }

  async test(dir: string, files: readonly string[]): Promise<boolean> {
    const paths = files.map((f) => `./${f}`);
    // Убитому мутанту хватает первого упавшего теста.
    return (await this.spawn(dir, ['bun', 'test', '--bail', ...paths])) === 0;
  }

  async typecheck(dir: string): Promise<boolean | undefined> {
    // `tsc` проекта или выше — до корня копии (монорепо: в корне).
    for (let at = dir; ; at = dirname(at)) {
      const tsc = join(at, 'node_modules/.bin/tsc');
      if (existsSync(tsc))
        return (await this.spawn(dir, [tsc, '--noEmit'])) === 0;
      if (at === this.copy || dirname(at) === at) return undefined;
    }
  }

  stop(): void {
    this.current?.kill();
  }

  imports(file: string): readonly string[] {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return [];
    }
    // Shebang ломает `scanImports`: строка — не код модуля.
    if (text.startsWith('#!')) text = text.slice(text.indexOf('\n') + 1);
    let found: Bun.Import[];
    try {
      found = new Bun.Transpiler({
        loader: file.endsWith('x') ? 'tsx' : 'ts',
      }).scanImports(text);
    } catch {
      return [];
    }
    const out: string[] = [];
    for (const { path } of found) {
      try {
        out.push(realpathSync(Bun.resolveSync(path, dirname(file))));
      } catch {
        // пакет без файла, встроенный модуль — не узел графа
      }
    }
    return out;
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

  /** Каталог `at` репо — в копию: файлы копией, ссылки ссылкой, `.git` — нет */
  private static tree(root: string, copy: string, at: string): void {
    mkdirSync(join(copy, at), { recursive: true });
    for (const entry of readdirSync(join(root, at), { withFileTypes: true })) {
      const path = join(at, entry.name);
      // Сама копия — если временный каталог внутри репо.
      if (entry.name === '.git' || join(root, path) === copy) continue;
      if (entry.isSymbolicLink()) {
        symlinkSync(readlinkSync(join(root, path)), join(copy, path));
      } else if (entry.name === 'node_modules' && entry.isDirectory()) {
        ProcessRunner.modules(root, copy, path);
      } else if (entry.isDirectory()) {
        ProcessRunner.tree(root, copy, path);
      } else if (entry.isFile()) {
        copyFileSync(join(root, path), join(copy, path));
      }
    }
  }

  /**
   * Каталог `node_modules` (и `@scope` в нём): пакет — ссылкой на оригинал;
   * ссылка пакета в репо вне `node_modules` (workspace) — на его копию, иначе
   * тест соседнего пакета гонялся бы против немутированного кода.
   */
  private static modules(root: string, copy: string, at: string): void {
    mkdirSync(join(copy, at), { recursive: true });
    for (const entry of readdirSync(join(root, at), { withFileTypes: true })) {
      const path = join(at, entry.name);
      const to = join(copy, path);
      if (entry.name.startsWith('@') && entry.isDirectory()) {
        ProcessRunner.modules(root, copy, path);
        continue;
      }
      let target = join(root, path);
      if (entry.isSymbolicLink()) {
        target = resolve(dirname(target), readlinkSync(target));
        const inside = relative(root, target);
        const own =
          !inside.startsWith('..') &&
          !isAbsolute(inside) &&
          !inside.split(sep).includes('node_modules');
        if (own) target = join(copy, inside);
      }
      symlinkSync(target, to);
    }
  }

  /** Снять копии прогонов, чей процесс умер: имя `dmg-mutate-<pid>-…` */
  private sweep(): void {
    for (const name of readdirSync(this.temp)) {
      const pid = Number(/^dmg-mutate-(\d+)-/.exec(name)?.[1]);
      if (!pid || ProcessRunner.alive(pid)) continue;
      rmSync(join(this.temp, name), { recursive: true, force: true });
    }
  }

  private static alive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
  }
}

/**
 * Команда `dmg-core mutate [--base <ref>] [--all] [--report <файл>]
 * [--strict] [--tests <тест>]… [<файл>…]` (D-143): мутации изменённых строк
 * против `--base` (умолчание `main`; рабочее дерево включено), с `--all` —
 * всех строк файлов (база не нужна, если файлы названы). Изменённое — от
 * общего предка базы и `HEAD`. Файлов нет — изменённые файлы кода вне тестов
 * в каталоге запуска (`.ts`, `.tsx`, `.mts`, `.cts`; удалённые — нет). Прогон
 * — в копии репо, в каталоге запуска внутри неё: сначала связанные тесты —
 * по имени (`relatedTests`), по графу импортов тестов каталога запуска (не
 * дальше двух шагов, `ImportGraph`, D-151) и `--tests` — и `tsc` без
 * мутаций: красные тесты исключают файл (красны только по графу — файл идёт
 * с тестами по имени), красный `tsc` выключает отсев; новый файл вне git —
 * все строки;
 * затем на мутант — `bun test`, выживший — `tsc --noEmit`: не собирается —
 * отсеян типами. Нет базы или не git — отказ, код 1. `--report` — строка в
 * файл отчёта работы от каталога запуска (нет — заводится с шапкой).
 * `--strict` — не ok при выживших. Сигнал — копия снята, код 128 + номер.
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
    if (!(args.all && args.files.length > 0)) {
      this.git(
        ['rev-parse', '--verify', '--quiet', `${args.base}^{commit}`],
        () => {
          throw new MutateError(
            `dmg-core mutate: нет базы «${args.base}» — назови её: --base <ветка или коммит>`,
          );
        },
      );
    }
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
      ...done.graphRed.map(
        (file) =>
          `- ${file} — тесты по графу красные до мутаций, по имени тестов нет: файл пропущен`,
      ),
      ...done.narrowed.map(
        (file) =>
          `- ${file} — тесты по графу красные до мутаций: только по имени и \`--tests\``,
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
      MutateCommand.append(resolve(this.cwd, args.report), row);
      out.push('', `Строка отчёта — ${args.report}`);
    }
    const ok = !(args.strict && survived.length > 0);
    return { ok, out, messages: [] };
  }

  private async mutate(root: string, args: Args) {
    // Пути — от корня репо; тесты и `tsc` — в каталоге запуска внутри копии.
    const fromRoot = (f: string) => relative(root, resolve(this.cwd, f));
    const listed = this.lines([
      'ls-files',
      '--full-name',
      '--cached',
      '--others',
      '--exclude-standard',
    ]);
    // Новые файлы вне git — целиком: диффа против базы у них нет.
    const fresh = new Set(
      this.lines([
        'ls-files',
        '--full-name',
        '--others',
        '--exclude-standard',
      ]).filter((f) => CODE.test(f)),
    );
    // Тесты другого имени — по графу импортов (D-151).
    const graph = new ImportGraph(
      realpathSync(root),
      listed.filter((f) => TEST.test(f)),
      (file) => this.runner.imports(file),
    );
    // Изменённое веткой: от общего предка, а не от ушедшей вперёд базы.
    const base = args.all
      ? args.base
      : this.git(['merge-base', args.base, 'HEAD'], () => args.base).trim();
    const files =
      args.files.length > 0
        ? args.files.map(fromRoot)
        : this.lines([
            'diff',
            '--name-only',
            '--diff-filter=d',
            base,
            '--',
            '.',
          ])
            .filter((f) => CODE.test(f) && !fresh.has(f))
            .concat([...fresh]);
    const rows: Row[] = [];
    const untested: string[] = [];
    const red: string[] = [];
    const narrowed: string[] = [];
    const graphRed: string[] = [];
    // `tsc` без мутаций — один раз, на первом выжившем.
    let typed: 'да' | 'нет tsc' | 'красный' | undefined;
    const dir = this.runner.prepare(root);
    const at = join(dir, relative(root, this.cwd));
    const onSignal = (signal: NodeJS.Signals) => {
      this.runner.stop?.();
      this.runner.cleanup(dir);
      process.exit(128 + constants.signals[signal]);
    };
    for (const signal of SIGNALS) process.on(signal, onSignal);
    try {
      for (const file of files) {
        const inRun = (list: readonly string[]) =>
          [...new Set(list)].map((t) => relative(at, join(dir, t)));
        const named = inRun([
          ...relatedTests(file, listed),
          ...args.tests.map(fromRoot),
        ]);
        let tests = inRun([
          ...relatedTests(file, listed),
          ...graph.testsOf(file),
          ...args.tests.map(fromRoot),
        ]);
        if (tests.length === 0) {
          untested.push(file);
          continue;
        }
        if (!(await this.runner.test(at, tests))) {
          // Тест по графу бывает красным сам по себе (окружение пакета, e2e):
          // файл не теряется — идёт с тестами по имени, как до графа.
          const narrow =
            named.length > 0 &&
            named.length < tests.length &&
            (await this.runner.test(at, named));
          if (!narrow) {
            (named.length === 0 ? graphRed : red).push(file);
            continue;
          }
          narrowed.push(file);
          tests = named;
        }
        const path = join(dir, file);
        const text = readFileSync(path, 'utf8');
        const source = text.split('\n');
        const lines =
          args.all || fresh.has(file)
            ? source.map((_, i) => i + 1)
            : changedLines(
                this.git(
                  ['diff', '-U0', base, '--', `:(top)${file}`],
                  () => '',
                ),
              );
        try {
          for (const line of lines) {
            for (const mutant of mutantsOf(source[line - 1] ?? '')) {
              const mutated = [...source];
              mutated[line - 1] = mutant.text;
              writeFileSync(path, mutated.join('\n'));
              let outcome: Outcome = 'убит';
              if (await this.runner.test(at, tests)) {
                if (typed === undefined) {
                  writeFileSync(path, text);
                  const base = await this.runner.typecheck(at);
                  typed =
                    base === undefined ? 'нет tsc' : base ? 'да' : 'красный';
                  writeFileSync(path, mutated.join('\n'));
                }
                const builds =
                  typed === 'да' ? await this.runner.typecheck(at) : true;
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
    return { rows, untested, red, graphRed, narrowed, typed };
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
