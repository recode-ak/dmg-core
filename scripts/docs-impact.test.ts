import { afterEach, describe, expect, it } from 'bun:test';
import {
  cpSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCovers } from './covers-check';

const SCRIPT = join(import.meta.dir, 'docs-impact.ts');

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
});

/** Файл во временном каталоге ОС */
function file(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'docs-impact-'));
  dirs.push(dir);
  const path = join(dir, 'brief.md');
  writeFileSync(path, text);
  return path;
}

function run(...args: string[]) {
  const proc = Bun.spawnSync(['bun', SCRIPT, ...args]);
  return {
    code: proc.exitCode,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

describe('docs:impact --check: отказы аргументов', () => {
  const brief = () => file('# Бриф\n\n## Сдача\n\n- нет\n');

  it('`--check` без `--base` — код 2, использование', () => {
    const out = run('--check', brief());
    expect(out.code).toBe(2);
    expect(out.stderr).toContain('использование: bun run docs:impact');
  });

  it('`--check` без файла — код 2', () => {
    expect(run('--check', '--base', 'HEAD').code).toBe(2);
  });

  it('файла нет — код 2', () => {
    const out = run('--check', '/нет/такого.md', '--base', 'HEAD');
    expect(out.code).toBe(2);
    expect(out.stderr).toContain('нет файла /нет/такого.md');
  });

  it('в файле нет раздела «Сдача» — код 2', () => {
    const path = file('# Бриф\n\n## Цель\n');
    const out = run('--check', path, '--base', 'HEAD');
    expect(out.code).toBe(2);
    expect(out.stderr).toContain('нет раздела «Сдача»');
  });

  it('`--base` не коммит — код 2', () => {
    const out = run('--check', brief(), '--base', 'нет-такой-базы');
    expect(out.code).toBe(2);
    expect(out.stderr).toContain('нет-такой-базы');
  });
});

describe('docs:impact без --check — прежний вывод', () => {
  it('путь — документы с covers по нему', () => {
    const out = run('src/cli/docs/work-index.ts');
    expect(out.code).toBe(0);
    expect(out.stdout).toContain('docs/reference/docs-format.md');
  });
});

describe('docs:impact --check: сверка', () => {
  const ROOT = join(import.meta.dir, '..');
  const all = readCovers(ROOT).docs.map((doc) => doc.path);
  /** Первый коммит истории пакета: против него фаза правит всё, CLI тоже */
  const rootCommit = () =>
    Bun.spawnSync(['git', 'rev-list', '--max-parents=0', 'HEAD'], { cwd: ROOT })
      .stdout.toString()
      .trim()
      .split('\n')[0] ?? '';

  it('сдача называет все документы с covers — код 0, «названы все»', () => {
    const lines = all.map((path) => `- \`${path}\` — обновлён.`);
    // Строка e2e — чтобы тест не зависел от правок CLI в рабочем дереве.
    lines.push('- `bun run e2e` — зелёный.');
    const out = run(
      '--check',
      file(`## Сдача\n\n${lines.join('\n')}\n`),
      '--base',
      'HEAD',
    );
    expect(out.code).toBe(0);
    expect(out.stdout).toContain('docs:impact: названы все');
  });

  it('пустая сдача против корня истории — код 1, пропуски списком', () => {
    const first =
      Bun.spawnSync(['git', 'rev-list', '--max-parents=0', 'HEAD'], {
        cwd: ROOT,
      })
        .stdout.toString()
        .trim()
        .split('\n')[0] ?? '';
    const out = run('--check', file('## Сдача\n\n- нет\n'), '--base', first);
    expect(out.code).toBe(1);
    expect(out.stderr).toContain('— не назван в сдаче');
  });

  it('фаза правит CLI, документы названы, строки e2e нет — код 1 и строка об e2e', () => {
    const first = rootCommit();
    const lines = all.map((path) => `- \`${path}\` — обновлён.`);
    const out = run(
      '--check',
      file(`## Сдача\n\n${lines.join('\n')}\n`),
      '--base',
      first,
    );
    expect(out.code).toBe(1);
    expect(out.stderr).toContain('в сдаче нет строки «bun run e2e» с итогом');
    expect(out.stderr).not.toContain('— не назван в сдаче');
  });

  const full = (...extra: string[]) =>
    file(
      `## Сдача\n\n${[...all.map((path) => `- \`${path}\` — обновлён.`), '- `bun run e2e` — зелёный.', ...extra].join('\n')}\n`,
    );
  const GREP = "- `git grep -n '^const E2E_DIRS' -- scripts`";

  it('команда git grep: место не названо — код 1 и готовая строка', () => {
    const out = run('--check', full(GREP), '--base', 'HEAD');
    expect(out.code).toBe(1);
    expect(out.stderr).toMatch(/scripts\/covers-check\.ts:\d+/);
  });

  it('место названо — код 0 и счётчик', () => {
    const line = run('--check', full(GREP), '--base', 'HEAD').stderr.match(
      /scripts\/covers-check\.ts:\d+/,
    )?.[0];
    const out = run('--check', full(GREP, `- ${line}`), '--base', 'HEAD');
    expect(out.code).toBe(0);
    expect(out.stdout).toContain('; команд git grep: 1, мест: 1');
  });

  it('без команд — код 0, нули видны', () => {
    const out = run('--check', full(), '--base', 'HEAD');
    expect(out.stdout).toContain('; команд git grep: 0, мест: 0');
  });

  it('команды — только из последней «Сдачи»', () => {
    const lines = all.map((path) => `- \`${path}\` — обновлён.`);
    const text = [
      '## Сдача',
      GREP,
      '## Сдача добавки',
      ...lines,
      '- `bun run e2e` — зелёный.',
    ].join('\n');
    const out = run('--check', file(`${text}\n`), '--base', 'HEAD');
    expect(out.code).toBe(0);
    expect(out.stdout).toContain('; команд git grep: 0, мест: 0');
  });

  it('та же сдача со строкой e2e — код 0', () => {
    const lines = all.map((path) => `- \`${path}\` — обновлён.`);
    lines.push('- `bun run e2e` — e2e: ok, код 0.');
    const out = run(
      '--check',
      file(`## Сдача\n\n${lines.join('\n')}\n`),
      '--base',
      rootCommit(),
    );
    expect(out.code).toBe(0);
  });
});

describe('docs:impact --check: файл сдачи внутри репозитория', () => {
  /** Копия пакета без документов во временном репозитории */
  function copy(): string {
    const root = mkdtempSync(join(tmpdir(), 'docs-impact-repo-'));
    dirs.push(root);
    const from = join(import.meta.dir, '..');
    for (const name of ['scripts', 'src', 'package.json', 'tsconfig.json']) {
      cpSync(join(from, name), join(root, name), { recursive: true });
    }
    symlinkSync(join(from, 'node_modules'), join(root, 'node_modules'));
    for (const args of [
      ['init', '-q'],
      ['add', '-A', '--', 'scripts', 'src', 'package.json', 'tsconfig.json'],
      ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 't'],
    ]) {
      Bun.spawnSync(['git', ...args], { cwd: root });
    }
    return root;
  }

  it('слово из самой сдачи — своё место не требуется, код 0', () => {
    const root = copy();
    // Слово собрано из частей: в копии лежит и этот тест.
    const word = ['только', 'вСдаче'].join('');
    writeFileSync(
      join(root, 'brief.md'),
      `## Сдача\n\n- \`git grep -n ${word}\`\n`,
    );
    const proc = Bun.spawnSync(
      [
        'bun',
        join(root, 'scripts/docs-impact.ts'),
        '--check',
        'brief.md',
        '--base',
        'HEAD',
      ],
      { cwd: root },
    );
    expect(proc.stderr.toString()).toBe('');
    expect(proc.stdout.toString()).toContain('команд git grep: 1, мест: 0');
    expect(proc.exitCode).toBe(0);
  }, 30_000);
});
