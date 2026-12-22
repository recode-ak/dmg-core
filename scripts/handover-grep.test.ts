import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'bun';
import type { GitRun } from './covers-check';
import {
  gitIn,
  grepArgs,
  grepArgv,
  grepCommands,
  grepHandover,
} from './handover-grep';

const md = (...lines: string[]) => `${lines.join('\n')}\n`;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
});

/** Репозиторий во временном каталоге; `fresh` — новые файлы вне git */
function repo(
  files: Record<string, string>,
  fresh: Record<string, string> = {},
): string {
  const root = mkdtempSync(join(tmpdir(), 'handover-grep-'));
  dirs.push(root);
  const write = (all: Record<string, string>) => {
    for (const [path, text] of Object.entries(all)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  };
  write(files);
  spawnSync(['git', 'init', '-q'], { cwd: root });
  spawnSync(['git', 'add', '-A'], { cwd: root });
  write(fresh);
  return root;
}

const TWO = {
  'docs/x.md': md('ключ', 'прочее', 'ключ'),
  'work/w.md': md('ключ'),
};

/** Сверка раздела «Сдача» из строк `lines` против репозитория `root` */
function check(root: string, ...lines: string[]) {
  return grepHandover({
    section: md('## Сдача', ...lines),
    root,
    file: 'work/works/w/work.md',
    git: gitIn(root),
  });
}

describe('grepCommands: команды раздела', () => {
  const commands = (...lines: string[]) =>
    grepCommands(md(...lines)).commands.map((c) => c.trim());

  it('inline-код и строка ограды, в ограде можно с `$ `', () => {
    expect(
      commands(
        '- поиск `git grep -n x`.',
        '```sh',
        '$ git grep y',
        'git grep z',
        'docs/a.md:1:git grep не-команда',
        '```',
      ),
    ).toEqual(['git grep -n x', 'git grep y', 'git grep z']);
  });

  it('inline-код через один перенос строки склеивается, CRLF', () => {
    expect(commands('- поиск `git grep -n\r', '  x` — всё')).toEqual([
      'git grep -n x',
    ]);
  });

  it('ограда с отступом 4+ (вложенный пункт), два пробела, `$ ` в inline', () => {
    expect(
      commands(
        '- пункт',
        '  - вложенный',
        '      ```sh',
        '      git grep a',
        '      ```',
        '`git  grep b` и `$ git grep c`',
      ),
    ).toEqual(['git grep a', 'git  grep b', 'git grep c']);
  });

  it('голое `git grep`, `git grep …`, `git grep ...` — не команда', () => {
    expect(
      commands('`git grep`, `git grep …`, `git grep ...`, `git grepper x`'),
    ).toEqual([]);
  });

  it('последняя строка раздела без перевода строки читается', () => {
    expect(grepCommands('`git grep x`').commands).toEqual(['git grep x']);
  });

  it('с двумя переносами строки — не команда', () => {
    expect(commands('`git grep -n', 'x', 'y`')).toEqual([]);
  });

  it('одиночная кавычка в соседнем абзаце не сбивает пары', () => {
    expect(commands('знак ` один', '', '`git grep x`')).toEqual(['git grep x']);
  });

  it('кавычка после ограды не парится с кавычкой до неё', () => {
    expect(commands('знак ` один', '```', '```', '`git grep x`')).toEqual([
      'git grep x',
    ]);
  });

  it('одиночная кавычка в соседнем пункте не сбивает пары', () => {
    expect(commands('- знак ` один', '- `git grep x`')).toEqual(['git grep x']);
  });

  it('двойные обратные кавычки и несколько кодов в строке', () => {
    expect(commands('``git grep "`"`` и `a` `git grep b`')).toEqual([
      'git grep "`"',
      'git grep b',
    ]);
  });

  it('rest — раздел без команд', () => {
    const { rest } = grepCommands(
      md('`git grep x -- docs/x.md:1` docs/y.md:2', '```', 'git grep z', '```'),
    );
    expect(rest).not.toContain('git grep');
    expect(rest).not.toContain('docs/x.md:1');
    expect(rest).toContain('docs/y.md:2');
  });
});

describe('grepArgv: разбор как в sh', () => {
  it('кавычки и обратная косая', () => {
    expect(grepArgv(`'a\\|b' "\\.stop" ':!work' '*package.json'`)).toEqual({
      argv: ['a\\|b', '\\.stop', ':!work', '*package.json'],
    });
    expect(grepArgv(`"a\\"b\\$c\\\\d" x\\ y a"b"'c' :!docs ''`)).toEqual({
      argv: ['a"b$c\\d', 'x y', 'abc', ':!docs', ''],
    });
    expect(grepArgv('"a$" "b$ c" a\\*')).toEqual({
      argv: ['a$', 'b$ c', 'a*'],
    });
  });

  it('`(` и `{` в двойных кавычках sh читает буквально', () => {
    expect(grepArgv('"a{b" "a(b"')).toEqual({ argv: ['a{b', 'a(b'] });
  });

  it('табуляция разделяет, пробел в конце слова не добавляет', () => {
    expect(grepArgv('a\tb ')).toEqual({ argv: ['a', 'b'] });
  });

  it.each([
    'x | grep y',
    'x; rm -rf y',
    'x & y',
    'x < f',
    'x > f',
    '$(x)',
    '`x`',
    'a$b',
    'f(x)',
    'x)',
    'x #y',
    'docs/*.md',
    'a?',
    'a[1]',
    '{a,b}',
    '"`x`"',
    '"$x"',
    '"$1"',
    '"$("',
    `"\${x}"`,
    "'a",
    '"a',
    'a\\',
  ])('отказ: %s', (command) => {
    expect(grepArgv(command)).toHaveProperty('error');
  });
});

describe('grepArgs: белый список и образец', () => {
  it.each(
    [
      ['-nE', 'x'],
      ['-ne', 'x'],
      ['-e', 'a', '--and', '--not', '-e', 'b', '--or', '-e', 'c'],
      ['-e', '--foo'],
      ['-niwFGPI', '--untracked', 'x', '--', 'docs', ':!work'],
    ].map((argv: string[]) => ({ argv })),
  )('проходит: $argv', ({ argv }) => {
    expect(grepArgs(argv)).not.toHaveProperty('error');
  });

  it('пути — всё после `--`', () => {
    expect(grepArgs(['x', '--', 'a', '-v'])).toEqual({ paths: ['a', '-v'] });
  });

  it.each(
    [
      ['-O', 'x'],
      ['-nO', 'x'],
      ['-Ocmd', 'x'],
      ['--open-files-in-pager=sh', 'x'],
      ['--open-f=x', 'x'],
      ['--textconv', 'x'],
      ['-f', 'x'],
      ['--no-index', 'x'],
      ['-l', 'x'],
      ['-c', 'x'],
      ['-v', 'x'],
      ['-a', 'x'],
      ['--untr', 'x'],
      ['-en', 'x'],
      ['-efoo'],
      ['-', 'x'],
      ['x', 'HEAD'],
      ['x', 'docs'],
      ['-e', 'x', 'docs'],
      [''],
      ['-e', ''],
      ['-e'],
      ['-n'],
      ['--', 'docs'],
    ].map((argv: string[]) => ({ argv })),
  )('отказ: $argv', ({ argv }) => {
    expect(grepArgs(argv)).toHaveProperty('error');
  });

  it('позиционный лишний — подсказка про `--`', () => {
    expect(grepArgs(['x', 'docs'])).toEqual({
      error: expect.stringContaining('пути — после `--`'),
    });
  });
});

describe('grepHandover: сверка мест', () => {
  it('нет команд — чисто, счётчики нули', () => {
    const root = repo(TWO);
    expect(check(root, '`git grep`, `git grep …`')).toEqual({
      commands: 0,
      places: 0,
      errors: [],
    });
  });

  it('всё названо; work/ не требуется', () => {
    const root = repo(TWO);
    expect(check(root, '`git grep -n ключ`', '- docs/x.md:1,3')).toEqual({
      commands: 1,
      places: 2,
      errors: [],
    });
  });

  it('не названа одна из двух строк — готовая строка', () => {
    const root = repo(TWO);
    const { errors } = check(root, '`git grep ключ`', '- docs/x.md:1');
    expect(errors).toEqual([expect.stringContaining('docs/x.md:3')]);
  });

  it('ошибка на файл — все строки диапазонами', () => {
    const root = repo({ 'docs/x.md': md('k', 'k', 'z', 'k', 'z', 'k', 'k') });
    const { errors } = check(root, '`git grep k`');
    expect(errors).toEqual([expect.stringContaining('docs/x.md:1-2,4,6-7')]);
  });

  it('место только внутри команды — не названо', () => {
    const root = repo({ 'docs/x.md': md('docs/x.md:1') });
    const { errors } = check(root, "`git grep 'docs/x.md:1'`");
    expect(errors).toHaveLength(1);
  });

  it.each([
    'docs/x.md:1-3',
    'docs/x.md:1–3',
    '`docs/x.md:1,3`',
    '[строки](x) — ../../docs/x.md:1,3',
    './docs/x.md:1,3',
    '[docs/x.md:1,3](../../../docs/x.md)',
    '```\ndocs/x.md:1:ключ\ndocs/x.md:3:ключ\n```',
  ])('форма места принята: %s', (line) => {
    expect(check(repo(TWO), '`git grep ключ`', line).errors).toEqual([]);
  });

  it.each([
    'docs/x.md:13 docs/x.md:30',
    'adocs/x.md:1,3',
    'аdocs/x.md:1,3',
    'x.md:1,3',
    'node/docs/x.md:1,3',
    '.../docs/x.md:1,3',
    'docs/x.md 1,3',
  ])('форма места не принята: %s', (line) => {
    expect(check(repo(TWO), '`git grep ключ`', line).errors).toHaveLength(1);
  });

  it('путь с пробелом и кириллицей', () => {
    const root = repo({ 'docs/мой лист.md': md('ключ') });
    expect(
      check(root, '`git grep ключ`', '- docs/мой лист.md:1').errors,
    ).toEqual([]);
  });

  it('новый файл вне git — требуется; бинарный — нет', () => {
    const root = repo(TWO, { 'new.ts': 'ключ\n', 'bin.dat': 'ключ\0\n' });
    const { errors } = check(root, '`git grep ключ`', '- docs/x.md:1,3');
    expect(errors).toEqual([expect.stringContaining('new.ts:1')]);
  });

  it('найдено только в work/ или в файле сдачи — не требуется', () => {
    const root = repo({ 'work/w.md': 'ключ\n', 'brief.md': 'ключ\n' });
    const out = grepHandover({
      section: md('## Сдача', '`git grep ключ`'),
      root,
      file: join(root, 'brief.md'),
      git: gitIn(root),
    });
    expect(out).toEqual({ commands: 1, places: 0, errors: [] });
  });

  it('ничего не найдено — чисто', () => {
    expect(check(repo(TWO), '`git grep нет-такого`').errors).toEqual([]);
  });

  it('путь после `--`: несуществующий, вне репо — отказ; магия и шаблон — нет', () => {
    const root = repo(TWO);
    expect(check(root, '`git grep ключ -- nosuch`').errors).toEqual([
      expect.stringContaining('нет пути nosuch'),
    ]);
    expect(check(root, '`git grep ключ -- /tmp`').errors).toHaveLength(1);
    expect(check(root, "`git grep ключ -- ':!docs' '*.none'`").errors).toEqual(
      [],
    );
  });

  it('существующий путь после `--` проходит', () => {
    expect(
      check(repo(TWO), '`git grep ключ -- docs`', '- docs/x.md:1,3').errors,
    ).toEqual([]);
  });

  it('два пробела после git — команда повторяется', () => {
    const { errors } = check(repo(TWO), '`git  grep ключ`');
    expect(errors).toEqual([expect.stringContaining('docs/x.md:1,3')]);
  });

  it.each([
    ['непарная кавычка раньше в пункте', '- знак ` и `git grep -n ключ`'],
    ['inline через два переноса', '`git grep -n\nключ\nдальше`'],
    ['флаг без кавычек кода', "git grep 'ключ'"],
    ['кавычка без кода', 'git grep "ключ"'],
    ['не с начала строки ограды', '```\ncd x && git grep -n ключ\n```'],
  ])('похожее на команду, но не команда — отказ: %s', (_name, text) => {
    expect(check(repo(TWO), text).errors).toEqual([
      expect.stringContaining('команда не распознана'),
    ]);
  });

  it.each([
    'проверено: git grep по понятию',
    'git grep … и git grep ...',
    "```\ndocs/x.md:1:git grep -n 'x'\nмой лист.md:3:git grep -w x\n```",
    '`git grep` -n — флаг номера строки',
  ])('проза и строки вывода — не отказ: %s', (text) => {
    expect(check(repo(TWO), text).errors).toEqual([]);
  });

  it('ошибка git — отказ с stderr и командой', () => {
    const { errors } = check(repo(TWO), "`git grep '['`");
    expect(errors).toEqual([expect.stringContaining("git grep '['")]);
  });
});

describe('grepHandover: вызов git', () => {
  function fake(answer: Partial<ReturnType<GitRun>>) {
    const calls: string[][] = [];
    const git: GitRun = (args) => {
      calls.push([...args]);
      return { ok: false, code: 1, out: '', err: '', ...answer };
    };
    return { git, calls };
  }
  const run = (git: GitRun, command: string) =>
    grepHandover({
      section: md('## Сдача', command),
      root: '.',
      file: 'b.md',
      git,
    });

  it('настройки и флаги запуска, затем аргументы команды', () => {
    const { git, calls } = fake({});
    run(git, '`git grep -w x`');
    expect(calls).toEqual([
      [
        '-c',
        'grep.column=false',
        '-c',
        'grep.fullName=false',
        '-c',
        'grep.patternType=default',
        '-c',
        'grep.extendedRegexp=false',
        '-c',
        'submodule.recurse=false',
        'grep',
        '-z',
        '-n',
        '-I',
        '--no-color',
        '--no-textconv',
        '--untracked',
        '-w',
        'x',
      ],
    ]);
  });

  it.each([
    '`git grep -O x`',
    '`git grep -nO x`',
    '`git grep -Ocmd x`',
    '`git grep --open-f=x x`',
    '`git grep --textconv x`',
    '`git grep -f x`',
    '`git grep --no-index x`',
    '`git grep -l x`',
    '`git grep x | grep y`',
  ])('отказ, git не вызван: %s', (command) => {
    const { git, calls } = fake({});
    expect(run(git, command).errors).toHaveLength(1);
    expect(calls).toEqual([]);
  });

  it('«ничего не найдено» — только код 1; null и иной код — отказ', () => {
    expect(run(fake({ code: 1 }).git, '`git grep x`').errors).toEqual([]);
    expect(run(fake({ code: null }).git, '`git grep x`').errors).toEqual([
      expect.stringContaining('прерван: дольше 10 с или вывод больше 16 МБ'),
    ]);
    expect(
      run(fake({ code: 128, err: 'fatal: плохо' }).git, '`git grep x`').errors,
    ).toEqual([expect.stringContaining('fatal: плохо')]);
  });
});

describe('grepCommands: ограда тильдами', () => {
  it('команда в ограде `~~~` — тоже команда', () => {
    expect(grepCommands(md('~~~', 'git grep a', '~~~')).commands).toEqual([
      'git grep a',
    ]);
  });
});
