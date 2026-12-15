import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import type { DocsResult } from './docs-command.types';
import {
  changedLines,
  type Mutant,
  mutantsOf,
  relatedTests,
} from './mutate/mutants';

/** Запуск внешних команд в корне проекта: подменяется в тестах */
export type MutateRunner = {
  /** stdout `git <args>` */
  git(args: readonly string[]): string;
  /** `bun test` по файлам: прошли ли тесты */
  test(files: readonly string[]): boolean | Promise<boolean>;
  /** `tsc --noEmit` проекта: собирается ли; `undefined` — `tsc` в проекте нет */
  typecheck(): boolean | undefined | Promise<boolean | undefined>;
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

const REPORT_HEAD = [
  '# Мутации',
  '',
  'Строки дописывает `dmg-core mutate --report`; «Ложных» и «Пробелы» — исполнитель при сдаче фазы. Работа с этим файлом при закрытии подаёт платформе заявку «к сведению» (D-143).',
  '',
  '| Дата | Коммит | База | Мутантов | Убито | Выжило | Отсеяно типами | Ложных | Пробелы | Время, с | dmg-core |',
  '|---|---|---|---|---|---|---|---|---|---|---|',
].join('\n');

/**
 * Запуск через процессы ОС: Bun, git, `tsc` проекта. Тесты и `tsc` —
 * асинхронно: цикл событий свободен, сигнал доходит до обработчика команды,
 * а `stop` снимает идущий процесс — сиротой он не остаётся.
 */
export class ProcessRunner implements MutateRunner {
  private current: Bun.Subprocess | undefined;

  constructor(private readonly cwd: string) {}

  git(args: readonly string[]): string {
    const proc = Bun.spawnSync(['git', ...args], {
      cwd: this.cwd,
      stdin: 'ignore',
    });
    return proc.stdout.toString();
  }

  async test(files: readonly string[]): Promise<boolean> {
    return (
      (await this.spawn(['bun', 'test', ...files.map((f) => `./${f}`)])) === 0
    );
  }

  async typecheck(): Promise<boolean | undefined> {
    const tsc = join(this.cwd, 'node_modules/.bin/tsc');
    if (!existsSync(tsc)) return undefined;
    return (await this.spawn([tsc, '--noEmit'])) === 0;
  }

  stop(): void {
    this.current?.kill();
  }

  private async spawn(cmd: string[]): Promise<number> {
    this.current = Bun.spawn(cmd, {
      cwd: this.cwd,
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
}

/**
 * Команда `dmg-core mutate [--base <ref>] [--report <файл>] [--strict]
 * [--tests <тест>]… [<файл>…]` (D-143): мутации изменённых строк против
 * `--base` (умолчание `main`; рабочее дерево включено). Файлов нет —
 * изменённые `.ts` вне тестов. На мутант — `bun test` связанных тестов
 * (`relatedTests` и `--tests`); выживший проверяется `tsc --noEmit` проекта:
 * не собирается — отсеян типами. Файлы правятся на месте и восстанавливаются,
 * в том числе по Ctrl+C. `--report` — строка в файл отчёта работы (нет —
 * заводится с шапкой). `--strict` — не ok при выживших.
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
    let args: ReturnType<typeof MutateCommand.parse>;
    try {
      args = MutateCommand.parse(argv);
    } catch (error) {
      return { ok: false, usage: true, messages: [(error as Error).message] };
    }
    const root =
      this.runner.git(['rev-parse', '--show-toplevel']).trim() || this.cwd;
    const started = this.clock.now();
    const { rows, untested, typed } = await this.mutate(root, args);
    const seconds = ((this.clock.now() - started) / 1000).toFixed(1);
    const count = (o: Outcome) =>
      rows.filter(({ outcome }) => outcome === o).length;
    const survived = rows.filter(({ outcome }) => outcome === 'выжил');
    const out = [
      `## Мутации изменённых строк (против ${args.base})`,
      '',
      `Мутантов — ${rows.length}: убито ${count('убит')}, выжило ${survived.length}, отсеяно типами ${count('отсеян типами')}; ${seconds} с.`,
      ...(typed ? [] : ['Проверка типов не шла: нет `tsc` в проекте.']),
      ...untested.map(
        (file) => `- ${file} — нет связанных тестов (\`--tests\`)`,
      ),
    ];
    if (survived.length > 0) {
      out.push(
        '',
        '| Место | Замена | Строка мутанта | По делу или шум |',
        '|---|---|---|---|',
      );
      for (const { file, line, change, text } of survived) {
        out.push(`| ${file}:${line} | ${change} | \`${text.trim()}\` | |`);
      }
    }
    if (args.report !== undefined) {
      const commit = this.runner.git(['rev-parse', '--short', 'HEAD']).trim();
      const row = `| ${this.clock.today()} | ${commit} | ${args.base} | ${rows.length} | ${count('убит')} | ${survived.length} | ${count('отсеян типами')} |  |  | ${seconds} | ${this.version} |`;
      MutateCommand.append(join(root, args.report), row);
      out.push('', `Строка отчёта — ${args.report}`);
    }
    const ok = !(args.strict && survived.length > 0);
    return { ok, out, messages: [] };
  }

  private async mutate(
    root: string,
    args: ReturnType<typeof MutateCommand.parse>,
  ) {
    const listed = this.runner
      .git(['ls-files', '--cached', '--others', '--exclude-standard'])
      .split('\n')
      .filter(Boolean);
    const files =
      args.files.length > 0
        ? args.files
        : this.runner
            .git(['diff', '--name-only', args.base])
            .split('\n')
            .filter(
              (f) =>
                f.endsWith('.ts') &&
                !f.endsWith('.test.ts') &&
                !f.endsWith('.d.ts'),
            );
    const rows: Row[] = [];
    const untested: string[] = [];
    let typed = true;
    const originals = new Map<string, string>();
    const restore = () => {
      for (const [path, text] of originals) writeFileSync(path, text);
    };
    const onSignal = () => {
      this.runner.stop?.();
      restore();
      process.exit(130);
    };
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);
    try {
      for (const file of files) {
        const tests = [...relatedTests(file, listed), ...args.tests];
        if (tests.length === 0) {
          untested.push(file);
          continue;
        }
        const path = join(root, file);
        const text = readFileSync(path, 'utf8');
        originals.set(path, text);
        const source = text.split('\n');
        const diff = this.runner.git(['diff', '-U0', args.base, '--', file]);
        for (const line of changedLines(diff)) {
          for (const mutant of mutantsOf(source[line - 1] ?? '')) {
            const mutated = [...source];
            mutated[line - 1] = mutant.text;
            writeFileSync(path, mutated.join('\n'));
            let outcome: Outcome = 'убит';
            if (await this.runner.test(tests)) {
              const builds = await this.runner.typecheck();
              if (builds === undefined) typed = false;
              outcome = builds === false ? 'отсеян типами' : 'выжил';
            }
            rows.push({ ...mutant, file, line, outcome });
            writeFileSync(path, text);
          }
        }
      }
    } finally {
      restore();
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
    }
    return { rows, untested, typed };
  }

  private static parse(argv: readonly string[]) {
    const { values, positionals } = parseArgs({
      args: [...argv],
      options: {
        base: { type: 'string', default: 'main' },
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
