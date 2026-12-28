import {
  closeSync,
  copyFileSync,
  existsSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import type { DocsResult } from './docs-command.types';
import { ImportGraph } from './mutate/import-graph';
import { type ModuleLinks, moduleLinks } from './mutate/module-links';
import {
  changedLines,
  type Mutant,
  mutantsOf,
  parses,
  relatedTests,
} from './mutate/mutants';

/** Итог `git <args>`: код выхода и stdout */
export type GitResult = { readonly code: number; readonly out: string };

/**
 * Итог прогона тестов; `таймаут` и `память` — предел вышел, тесты не зелёные
 * и не красные
 */
export type TestRun = 'зелёные' | 'красные' | 'таймаут' | 'память';

/** Пределы прогона мутанта: время и память группы его процессов */
export type RunLimits = { readonly ms: number; readonly bytes: number };

/**
 * Прогон без мутаций: `peak` — пик памяти группы в байтах, нет `ps` —
 * `undefined`; `red` — первый красный тест: `<файл>, «<имя>»`
 */
export type Baseline = {
  readonly run: TestRun;
  readonly peak?: number;
  readonly red?: string;
};

/** Запуск внешних команд: подменяется в тестах */
export type MutateRunner = {
  /** `git <args>` в корне проекта */
  git(args: readonly string[]): GitResult;
  /** Каталог прогона — копия проекта, где правятся мутанты */
  prepare(root: string): string;
  /** Снять каталог прогона */
  cleanup(dir: string): void;
  /** Прогон без мутаций: предел 300 с, памяти нет */
  baseline(dir: string, files: readonly string[]): Baseline | Promise<Baseline>;
  /** `bun test` по файлам в каталоге прогона; итог — сравнивать с `'зелёные'`: любая строка истинна */
  test(
    dir: string,
    files: readonly string[],
    limits: RunLimits,
  ): TestRun | Promise<TestRun>;
  /** `tsc --noEmit` в каталоге проекта внутри прогона; `undefined` — `tsc` в проекте нет */
  typecheck(dir: string): boolean | undefined | Promise<boolean | undefined>;
  /** Связи абсолютного файла, пути — реальные; не разобран — пусто */
  links(file: string): ModuleLinks;
  /** Остановить идущий процесс — по сигналу, до выхода */
  stop?(): void;
};

/** Время и дата: подменяются в тестах */
export type MutateClock = { now(): number; today(): string };

type Outcome =
  | 'убит'
  | 'выжил'
  | 'отсеян типами'
  | 'таймаут'
  | 'память'
  | 'не разобран';
type Row = Mutant & {
  readonly file: string;
  readonly line: number;
  readonly outcome: Outcome;
};
type Args = ReturnType<typeof MutateCommand.parse>;
/** Файл в строке о красных тестах; `tail` — что именно красно */
type Red = { readonly file: string; readonly tail: string };

/** Ошибка состояния репо: сообщение — пользователю, код 1 */
class MutateError extends Error {}

/** Код: `.ts`, `.tsx`, `.mts`, `.cts` — без тестов и объявлений типов */
const CODE = /(?<!\.test|\.d)\.[cm]?tsx?$/;
/** Файл теста: `.test.ts`, `.test.tsx`, `.test.mts`, `.test.cts` */
const TEST = /\.test\.[cm]?tsx?$/;
/** Пробы работы (`work/works/<работа>/probes/`) — не код и не тесты проекта */
const PROBE = /(^|\/)work\/works\/[^/]+\/probes\//;
/**
 * Помощники тестов и фикстуры (тестовый код D-70): из изменённых — не
 * мутируются, названные — да
 */
const HELPER = /\.(?:test-kit|fixture)\.[cm]?tsx?$/;
/** Предел одного теста, мс: умолчание `bun test` (5 с) под загрузкой роняет медленный */
const TEST_LIMIT = 30_000;
/** Дольше этого не ждём никогда, мс; он же предел прогона без мутаций и `tsc` */
const RUN_CEILING = 300_000;
/** Запас сверх прогонов без мутаций, мс: зависший асинхронно тест падает сам */
const SPARE = TEST_LIMIT;
/** Столько прогонов без мутаций ждём сверх запаса, но не меньше `SPARE` */
const RUNS = 3;
/** Предел памяти мутанта — не меньше этого, байт */
const MEMORY_FLOOR = 1024 ** 3;
/** Столько пиков прогона без мутаций держит предел памяти */
const PEAKS = 3;
/** Как часто меряется память группы процессов, мс */
const MEMORY_STEP = 500;
/** Сколько читать с конца stderr прогона без мутаций, байт */
const LOG_TAIL = 4 * 1024 * 1024;
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const;
/** Строка отчёта: строка таблицы, первая ячейка — дата (`\\|` в ячейках счёт столбцов сбивает) */
const REPORT_ROW = /^\| \d{4}-\d{2}-\d{2} \|/;
/** Строка шапки таблицы отчёта и разделитель под ней */
const REPORT_TABLE = /^\| Дата \| Коммит \|/;
const SEPARATOR = /^\|(?:\s*:?-+:?\s*\|)+\s*$/;

const REPORT_HEAD = [
  '# Мутации',
  '',
  'Строки дописывает `dmg-core mutate --report` — после последней строки таблицы; «Пробелы» — пропущенные командой файлы, таймауты, неразобранные и пробелы исполнителя, «Ложных» — исполнитель при сдаче фазы. Работа с этим файлом при закрытии подаёт платформе заявку «к сведению» (D-143).',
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

  /**
   * `temp` — где класть копии (умолчание — временный каталог ОС); `limit` —
   * предел прогона без мутаций и `tsc`, мс: у мутанта предел свой.
   */
  constructor(
    private readonly cwd: string,
    private readonly temp: string = tmpdir(),
    private readonly limit: number = RUN_CEILING,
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

  /**
   * stderr — в файл, а не в `pipe`: внук с унаследованным stderr держал бы
   * чтение. Файл — новый на прогон и снят с диска сразу: читается по
   * дескриптору, после сигнала и `kill -9` не остаётся.
   */
  async baseline(dir: string, files: readonly string[]): Promise<Baseline> {
    const path = join(this.temp, `dmg-mutate-${process.pid}-stderr`);
    const log = openSync(path, 'w+');
    rmSync(path);
    try {
      const { code, stopped, peak } = await this.spawn(
        dir,
        ProcessRunner.bunTest(files),
        { ms: this.limit, bytes: Number.POSITIVE_INFINITY },
        { stderr: log, sampled: true },
      );
      const run = stopped ?? (code === 0 ? 'зелёные' : 'красные');
      const red = run === 'красные' ? ProcessRunner.red(log) : undefined;
      return { run, peak, red };
    } finally {
      closeSync(log);
    }
  }

  async test(
    dir: string,
    files: readonly string[],
    limits: RunLimits,
  ): Promise<TestRun> {
    const { code, stopped } = await this.spawn(
      dir,
      ProcessRunner.bunTest(files),
      limits,
    );
    return stopped ?? (code === 0 ? 'зелёные' : 'красные');
  }

  async typecheck(dir: string): Promise<boolean | undefined> {
    // `tsc` проекта или выше — до корня копии (монорепо: в корне).
    for (let at = dir; ; at = dirname(at)) {
      const tsc = join(at, 'node_modules/.bin/tsc');
      if (existsSync(tsc)) {
        const limits = { ms: this.limit, bytes: Number.POSITIVE_INFINITY };
        return (await this.spawn(dir, [tsc, '--noEmit'], limits)).code === 0;
      }
      if (at === this.copy || dirname(at) === at) return undefined;
    }
  }

  stop(): void {
    if (this.current !== undefined) ProcessRunner.killGroup(this.current.pid);
  }

  links(file: string): ModuleLinks {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return { imports: [] };
    }
    // Shebang ломает `scanImports`: строка — не код модуля.
    if (text.startsWith('#!')) text = text.slice(text.indexOf('\n') + 1);
    let found: Bun.Import[];
    try {
      found = new Bun.Transpiler({
        loader: file.endsWith('x') ? 'tsx' : 'ts',
      }).scanImports(text);
    } catch {
      return { imports: [] };
    }
    return moduleLinks(
      text,
      found.map(({ path }) => path),
      (spec) => {
        try {
          return realpathSync(Bun.resolveSync(spec, dirname(file)));
        } catch {
          // пакет без файла, встроенный модуль — не узел графа
          return undefined;
        }
      },
    );
  }

  /**
   * Процесс — в своей группе, снимается группа: вместе с тем, что запустил
   * тест, и после обычного конца тоже. Свой таймер, а не `timeout` у `spawn`:
   * по коду выхода таймаут не отличить от чужого сигнала. `SIGKILL` —
   * синхронный цикл с обработчиком `SIGTERM` иначе не снять. Память группы —
   * по `ps`, пока предел конечен или нужен пик (`sampled`).
   */
  private async spawn(
    cwd: string,
    cmd: string[],
    limits: RunLimits,
    { stderr = 'ignore' as number | 'ignore', sampled = false } = {},
  ) {
    const proc = Bun.spawn(cmd, {
      cwd,
      stdin: 'ignore',
      stdout: 'ignore',
      stderr,
      detached: true,
    });
    this.current = proc;
    let stopped: 'таймаут' | 'память' | undefined;
    let peak: number | undefined;
    const stop = (why: 'таймаут' | 'память') => {
      stopped ??= why;
      ProcessRunner.killGroup(proc.pid);
    };
    const sample = () => {
      const bytes = ProcessRunner.memory(proc.pid);
      if (bytes === undefined) return;
      peak = Math.max(peak ?? 0, bytes);
      if (bytes > limits.bytes) stop('память');
    };
    if (sampled) sample();
    const watch =
      sampled || Number.isFinite(limits.bytes)
        ? setInterval(sample, MEMORY_STEP)
        : undefined;
    const timer = setTimeout(() => stop('таймаут'), limits.ms);
    try {
      return { code: await proc.exited, stopped, peak };
    } finally {
      clearTimeout(timer);
      clearInterval(watch);
      ProcessRunner.killGroup(proc.pid);
      this.current = undefined;
    }
  }

  /** Убитому мутанту хватает первого упавшего теста. */
  private static bunTest(files: readonly string[]): string[] {
    const paths = files.map((f) => `./${f}`);
    return ['bun', 'test', '--bail', `--timeout=${TEST_LIMIT}`, ...paths];
  }

  /** Группы уже нет (`ESRCH`; у macOS из одних зомби — `EPERM`) — не ошибка */
  private static killGroup(pid: number): void {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code !== 'ESRCH' && code !== 'EPERM') throw error;
    }
  }

  /** Память группы процессов в байтах; нет `ps` — `undefined` */
  private static memory(group: number): number | undefined {
    let found: { exitCode: number | null; stdout: Buffer };
    try {
      // два `-o`: в `-o pgid=,rss=` BSD читает `,rss=` как заголовок
      found = Bun.spawnSync(['ps', '-A', '-o', 'pgid=', '-o', 'rss='], {
        stdin: 'ignore',
        stderr: 'ignore',
      });
    } catch {
      return undefined;
    }
    if (found.exitCode !== 0) return undefined;
    let kilobytes = 0;
    for (const row of found.stdout.toString().split('\n')) {
      const [pgid, rss] = row.trim().split(/\s+/);
      if (Number(pgid) === group) kilobytes += Number(rss) || 0;
    }
    return kilobytes * 1024;
  }

  /**
   * Первый красный из stderr прогона с `--bail`: последний заголовок
   * `<файл>.test.ts:` (под `GITHUB_ACTIONS` — с `::group::`) и `(fail)
   * <имя>` после него; не загрузился — имени нет; нет заголовка — ничего.
   */
  private static red(log: number): string | undefined {
    const { size } = fstatSync(log);
    const tail = Buffer.alloc(Math.min(size, LOG_TAIL));
    readSync(log, tail, 0, tail.length, size - tail.length);
    const text = Bun.stripANSI(tail.toString());
    const header = [
      ...text.matchAll(/^(?:::group::)?(.+\.test\.[cm]?tsx?):$/gm),
    ].at(-1);
    if (header === undefined) return undefined;
    const name = [
      ...text
        .slice(header.index)
        .matchAll(/^\(fail\) (.+?)(?: \[[\d.]+m?s\])?$/gm),
    ].at(-1)?.[1];
    return name === undefined ? header[1] : `${header[1]}, «${name}»`;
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
 * — в копии репо, в каталоге запуска внутри неё: первый круг — тесты по
 * имени (`relatedTests`), по графу импортов тестов каталога запуска (не
 * дальше двух шагов, входы прозрачны, `ImportGraph`, D-151, D-184) и
 * `--tests`; красные до мутаций исключают файл (красны только по графу —
 * файл идёт с тестами по имени). Красный `tsc` выключает отсев; новый файл
 * вне git — все строки; пробы работ, помощники тестов и фикстуры из
 * изменённых — строкой вывода, не в прогон; файл без мутантов —
 * молча: ни тестов, ни строки. Прогон без мутаций задаёт пределы мутанта: время — 30 с и три таких
 * прогона (от 60 до 300 с), память группы — 1 ГБ или три пика. Мутант: не
 * разбирается — «не разобран», тесты не идут; иначе `bun test`: снят по
 * пределу — «таймаут» или «память» (не убит и не выжил), выживший — `tsc
 * --noEmit`: не собирается — отсеян типами (D-162), собирается — дальние
 * тесты (второй круг, свои пределы; первого круга нет — они первые). Нет
 * базы или не git — отказ, код 1. `--report` — строка в файл отчёта работы
 * от каталога запуска (нет — заводится с шапкой) после последней строки
 * отчёта; пропущенный файл с мутантами — в её «Пробелах».
 * Пропуск файла — строкой вывода (нет тестов, красные до мутаций).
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
    const timedOut = rows.filter(({ outcome }) => outcome === 'таймаут');
    const overgrown = rows.filter(({ outcome }) => outcome === 'память');
    const unparsed = count('не разобран');
    const scope = args.all
      ? 'все строки файлов'
      : `изменённые строки против ${args.base}`;
    const out = [
      `## Мутации: ${scope}`,
      '',
      `Мутантов — ${rows.length}: убито ${count('убит')}, выжило ${survived.length}, отсеяно типами ${count('отсеян типами')}${timedOut.length > 0 ? `, таймаут ${timedOut.length}` : ''}${overgrown.length > 0 ? `, снято по памяти ${overgrown.length}` : ''}${unparsed > 0 ? `, не разобрано ${unparsed}` : ''}; ${seconds} с.`,
      ...(done.typed === 'нет tsc'
        ? ['Проверка типов не шла: нет `tsc` в проекте.']
        : []),
      ...(done.typed === 'красный'
        ? ['Проверка типов не шла: `tsc` красный до мутаций.']
        : []),
      ...(done.unmeasured ? ['Предел памяти не держится: нет `ps`.'] : []),
      ...done.probes.map((file) => `- ${file} — проба работы: не мутируется`),
      ...done.helpers.map(
        (file) => `- ${file} — помощник тестов: не мутируется`,
      ),
      ...done.untested.map(
        (file) => `- ${file} — нет связанных тестов (\`--tests\`)`,
      ),
      ...done.red.map(
        ({ file, tail }) =>
          `- ${file} — тесты красные до мутаций: файл пропущен${tail}`,
      ),
      ...done.graphRed.map(
        ({ file, tail }) =>
          `- ${file} — тесты по графу красные до мутаций, по имени тестов нет: файл пропущен${tail}`,
      ),
      ...done.narrowed.map(
        ({ file, tail }) =>
          `- ${file} — тесты по графу красные до мутаций: только по имени и \`--tests\`${tail}`,
      ),
      ...done.farRed.map(
        ({ file, tail }) =>
          `- ${file} — дальние тесты красные до мутаций: выжившие проверены без них${tail}`,
      ),
      ...rows.flatMap(({ file, line, change, outcome }) => {
        const why =
          outcome === 'таймаут'
            ? 'таймаутом'
            : outcome === 'память'
              ? 'по памяти'
              : undefined;
        return why === undefined
          ? []
          : [`- ${file}:${line} — ${change}: снят ${why} — не убит и не выжил`];
      }),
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
      const places = (label: string, cut: readonly Row[]) =>
        cut.length > 0
          ? [`${label}: ${cut.map((r) => `${r.file}:${r.line}`).join(', ')}`]
          : [];
      const gaps = [
        ...done.skipped.map(({ file, why }) => `пропущено: ${file} — ${why}`),
        ...places('таймаут', timedOut),
        ...places('память', overgrown),
        ...(unparsed > 0 ? [`не разобрано: ${unparsed}`] : []),
      ]
        .join('; ')
        .replaceAll('|', '\\|');
      const row = `| ${this.clock.today()} | ${commit} | ${base} | ${rows.length} | ${count('убит')} | ${survived.length} | ${count('отсеян типами')} |  | ${gaps} | ${seconds} | ${this.version} |`;
      const headless = MutateCommand.append(
        resolve(this.cwd, args.report),
        row,
      );
      out.push('', `Строка отчёта — ${args.report}`);
      if (headless) out.push('Шапки отчёта не было — добавлена в конец.');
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
    ]).filter((f) => !PROBE.test(f));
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
      (file) => this.runner.links(file),
    );
    // Изменённое веткой: от общего предка, а не от ушедшей вперёд базы.
    const base = args.all
      ? args.base
      : this.git(['merge-base', args.base, 'HEAD'], () => args.base).trim();
    const changed =
      args.files.length > 0
        ? []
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
    const probes = changed.filter((f) => PROBE.test(f));
    const code = changed.filter((f) => !PROBE.test(f));
    const helpers = code.filter((f) => HELPER.test(f));
    const files =
      args.files.length > 0
        ? args.files.map(fromRoot)
        : code.filter((f) => !HELPER.test(f));
    const rows: Row[] = [];
    const untested: string[] = [];
    const red: Red[] = [];
    const narrowed: Red[] = [];
    const graphRed: Red[] = [];
    /** Дальние тесты файла красны до мутаций: выжившие — без них */
    const farRed: Red[] = [];
    /** Нет `ps` — предел памяти не держится */
    let unmeasured = false;
    /** Пропущенные файлы с мутантами — в «Пробелы» строки отчёта */
    const skipped: { file: string; why: string }[] = [];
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
    /** Текст файла в копии и номера его строк под мутации */
    const target = (file: string) => {
      const text = readFileSync(join(dir, file), 'utf8');
      const source = text.split('\n');
      const lines =
        args.all || fresh.has(file)
          ? source.map((_, i) => i + 1)
          : changedLines(
              this.git(['diff', '-U0', base, '--', `:(top)${file}`], () => ''),
            );
      return { text, source, lines };
    };
    /** Файл и мутанты его строк; файла нет в копии или это каталог — `undefined` */
    const planOf = (file: string) => {
      const stat = statSync(join(dir, file), { throwIfNoEntry: false });
      if (!stat?.isFile()) return undefined;
      const { text, source, lines } = target(file);
      const planned = lines.flatMap((line) =>
        mutantsOf(source[line - 1] ?? '', file).map((m) => ({ ...m, line })),
      );
      return { text, source, planned };
    };
    /** Прогон без мутаций: пределы мутанта по нему или чем красен */
    const measure = async (tests: readonly string[]) => {
      const before = this.clock.now();
      const { run, peak, red } = await this.runner.baseline(at, tests);
      unmeasured ||= peak === undefined;
      if (run !== 'зелёные') return { tail: MutateCommand.tail(run, red) };
      return { limits: MutateCommand.limits(this.clock.now() - before, peak) };
    };
    try {
      for (const file of files) {
        const found = planOf(file);
        // Мутировать нечего — и тесты искать незачем: ни прогона, ни строки.
        if (found?.planned.length === 0) continue;
        const inRun = (list: readonly string[]) =>
          [...new Set(list)].map((t) => relative(at, join(dir, t)));
        const named = inRun([
          ...relatedTests(file, listed),
          ...args.tests.map(fromRoot),
        ]);
        let tests = inRun([
          ...relatedTests(file, listed),
          ...graph.near(file),
          ...args.tests.map(fromRoot),
        ]);
        /** Дальние тесты: ими проверяют выжившего первого круга */
        const beyond = () =>
          inRun(graph.far(file)).filter((t) => !tests.includes(t));
        // Первого круга нет — дальние идут первым, второго тогда нет.
        const alone = tests.length === 0;
        if (alone) tests = beyond();
        if (tests.length === 0) {
          untested.push(file);
          if (found) skipped.push({ file, why: 'нет тестов' });
          continue;
        }
        // Названный файл, которого нет, при тестах — ошибка чтения, как и была.
        const { text, source, planned } = found ?? {
          ...target(file),
          planned: [],
        };
        let round = await measure(tests);
        if (round.limits === undefined) {
          // Тест по графу бывает красным сам по себе (окружение пакета, e2e):
          // файл не теряется — идёт с тестами по имени, как до графа.
          const byName =
            named.length > 0 && named.length < tests.length
              ? await measure(named)
              : undefined;
          if (byName?.limits === undefined) {
            const tail = (byName ?? round).tail;
            (named.length === 0 ? graphRed : red).push({ file, tail });
            skipped.push({ file, why: 'тесты красные до мутаций' });
            continue;
          }
          narrowed.push({ file, tail: round.tail });
          round = byName;
          tests = named;
        }
        const path = join(dir, file);
        // Исходник, который `scan` не берёт, — проверка выключена: иначе все
        // мутанты молча ушли бы в «не разобран».
        const checked = parses(file, text);
        /**
         * Второй круг: дальние тесты со своими пределами — меряются на
         * первом выжившем; `null` — их нет или они красные до мутаций
         */
        let second:
          | { tests: readonly string[]; limits: RunLimits }
          | null
          | undefined = alone ? null : undefined;
        /** Исход выжившего первого круга: дальние, если они есть */
        const further = async (mutant: string): Promise<Outcome> => {
          if (second === undefined) {
            const far = beyond();
            second = null;
            if (far.length > 0) {
              writeFileSync(path, text);
              const measured = await measure(far);
              writeFileSync(path, mutant);
              if (measured.limits === undefined)
                farRed.push({ file, tail: measured.tail });
              else second = { tests: far, limits: measured.limits };
            }
          }
          if (second === null) return 'выжил';
          const run = await this.runner.test(at, second.tests, second.limits);
          if (run === 'зелёные') return 'выжил';
          return run === 'красные' ? 'убит' : run;
        };
        try {
          for (const { line, ...mutant } of planned) {
            const mutated = [...source];
            mutated[line - 1] = mutant.text;
            const next = mutated.join('\n');
            let outcome: Outcome = 'не разобран';
            if (!checked || parses(file, next)) {
              writeFileSync(path, next);
              const run = await this.runner.test(at, tests, round.limits);
              outcome = run === 'красные' ? 'убит' : 'выжил';
              if (run === 'таймаут' || run === 'память') outcome = run;
              if (run === 'зелёные') {
                if (typed === undefined) {
                  writeFileSync(path, text);
                  const base = await this.runner.typecheck(at);
                  typed =
                    base === undefined ? 'нет tsc' : base ? 'да' : 'красный';
                  writeFileSync(path, next);
                }
                const builds =
                  typed === 'да' ? await this.runner.typecheck(at) : true;
                outcome =
                  builds === false ? 'отсеян типами' : await further(next);
              }
            }
            rows.push({ ...mutant, file, line, outcome });
          }
        } finally {
          writeFileSync(path, text);
        }
      }
    } finally {
      for (const signal of SIGNALS) process.off(signal, onSignal);
      this.runner.cleanup(dir);
    }
    return {
      rows,
      probes,
      helpers,
      untested,
      red,
      graphRed,
      narrowed,
      farRed,
      skipped,
      typed,
      unmeasured,
    };
  }

  /**
   * Пределы мутанта по прогону без мутаций в `ms` с пиком памяти `peak`: от
   * 60 до 300 с; память — не меньше 1 ГБ, без `ps` не держится.
   */
  private static limits(ms: number, peak: number | undefined): RunLimits {
    return {
      ms: Math.min(RUN_CEILING, SPARE + Math.max(SPARE, RUNS * ms)),
      bytes:
        peak === undefined
          ? Number.POSITIVE_INFINITY
          : Math.max(MEMORY_FLOOR, PEAKS * peak),
    };
  }

  /** Хвост строки о красных до мутаций: первый красный тест или предел */
  private static tail(run: TestRun, red: string | undefined): string {
    if (run === 'таймаут')
      return `; прогон снят по пределу ${RUN_CEILING / 1000} с`;
    return red === undefined ? '' : `; первый красный — ${red}`;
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

  /**
   * Строка в файл отчёта — сразу после последней строки отчёта (строка
   * таблицы с датой первой ячейкой: заметки исполнителя под ней и между
   * строками остаются на месте); строк нет — после разделителя шапки; нет и
   * шапки — шапка таблицы и строка в конец (`true`). Нет файла — с шапкой.
   */
  private static append(path: string, row: string): boolean {
    mkdirSync(dirname(path), { recursive: true });
    if (!existsSync(path)) {
      writeFileSync(path, `${REPORT_HEAD}\n${row}\n`);
      return false;
    }
    const old = readFileSync(path, 'utf8').trimEnd();
    if (old === '') {
      writeFileSync(path, `${REPORT_HEAD}\n${row}\n`);
      return false;
    }
    const lines = old.split('\n');
    let at = lines.findLastIndex((line) => REPORT_ROW.test(line));
    if (at === -1) {
      at = lines.findIndex(
        (line, i) =>
          REPORT_TABLE.test(line) && SEPARATOR.test(lines[i + 1] ?? ''),
      );
      if (at !== -1) at += 1;
    }
    const headless = at === -1;
    if (headless) {
      lines.push('', ...REPORT_HEAD.split('\n').slice(-2), row);
    } else {
      lines.splice(at + 1, 0, row);
    }
    writeFileSync(path, `${lines.join('\n')}\n`);
    return headless;
  }
}
