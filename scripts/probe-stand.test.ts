import { afterEach, describe, expect, it } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  analyzeTrace,
  claudeArgs,
  parseCli,
  prepareStand,
  replacePackage,
  succeeded,
  wordsInStand,
} from './probe-stand';

// Образец записан вызовом haiku; оставлены только поля, которые читает разбор
const use = (id: string, name: string, input: object) =>
  JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id, name, input }] },
  });
const done = (tool_use_id: string, is_error?: boolean) =>
  JSON.stringify({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id, is_error }] },
  });
const INIT = '{"type":"system","subtype":"init","cwd":"/stand"}';
const RESULT =
  '{"type":"result","subtype":"success","is_error":false,"result":"Сначала work/index.md.","total_cost_usd":0.0009,"duration_ms":2115}';
const sample = (entry: string) => [
  INIT,
  use('a', 'Glob', { pattern: 'docs/**/*.md' }),
  done('a'),
  use('b', 'Read', { file_path: entry }),
  '{"type":"rate_limit_event"}',
  done('b'),
  RESULT,
];
const ENTRY = '/stand/docs/product/entry.md';
const run = (lines: string[], entry = ENTRY, timedOut = false) =>
  analyzeTrace(lines.join('\n'), { stand: '/stand', entry, timedOut });

describe('analyzeTrace: след пробы', () => {
  it('лист открыт: номер действия, вызовы по порядку, ответ, цена', () => {
    expect(run(sample(ENTRY))).toEqual({
      outcome: 'opened',
      openedAt: 2,
      calls: ['Glob docs/**/*.md', 'Read docs/product/entry.md'],
      answer: 'Сначала work/index.md.',
      cost: 0.0009,
      durationMs: 2115,
    });
  });

  it('у потребителя свой docs/product/entry.md листом входа не считается', () => {
    const entry = '/stand/node_modules/dmg-core/docs/product/entry.md';
    expect(run(sample(ENTRY), entry).outcome).toBe('not-opened');
    expect(run(sample(entry), entry).outcome).toBe('opened');
  });

  it('неудачное чтение листа — не открыт', () => {
    const lines = [
      use('b', 'Read', { file_path: ENTRY }),
      done('b', true),
      RESULT,
    ];
    expect(run(lines).outcome).toBe('not-opened');
  });

  it('снятый по времени — свой исход, цена неизвестна', () => {
    const report = run([INIT, '{"type":"assist'], ENTRY, true);
    expect(report.outcome).toBe('timeout');
    expect(report.cost).toBeUndefined();
  });

  it('без итоговой записи и с is_error — ошибка', () => {
    expect(run([INIT]).outcome).toBe('error');
    const failed = RESULT.replace('"is_error":false', '"is_error":true');
    expect(run([INIT, failed]).outcome).toBe('error');
  });
});

describe('succeeded: стенд удаляется и код 0', () => {
  const report = (outcome: 'opened' | 'not-opened' | 'timeout' | 'error') => ({
    outcome,
    calls: [],
    answer: '',
  });

  it('открыт и не открыт — успех; снятый и ошибка — нет', () => {
    expect(succeeded([report('opened'), report('not-opened')])).toBeTrue();
    expect(succeeded([report('opened'), report('timeout')])).toBeFalse();
    expect(succeeded([report('error')])).toBeFalse();
  });
});

describe('parseCli: аргументы', () => {
  it('без --model — отказ', () => {
    expect(() => parseCli(['repo', 'branch', 'слова'])).toThrow('--model');
  });

  it('умолчания: N=1, 180 с, без настроек пользователя', () => {
    expect(parseCli(['repo', 'br', 'слова', '--model', 'haiku'])).toMatchObject(
      {
        branch: 'br',
        words: 'слова',
        runs: 1,
        timeoutSec: 180,
        withUser: false,
      },
    );
  });
});

describe('стенд из временных каталогов', () => {
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0))
      rmSync(dir, { recursive: true, force: true });
  });
  const temp = () => {
    const dir = mkdtempSync(join(tmpdir(), 'probe-stand-test-'));
    made.push(dir);
    return dir;
  };
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  const git = (cwd: string, ...args: string[]) => {
    const res = Bun.spawnSync(
      ['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      { cwd, env },
    );
    if (!res.success) throw new Error(res.stderr.toString());
    return res.stdout.toString().trim();
  };
  const put = (root: string, path: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), path);
  };
  const commit = (root: string, ...paths: string[]) => {
    for (const path of paths) put(root, path);
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'c');
  };

  it('main не от вершины работы, reviews/ и probes.md убраны, remote нет', () => {
    const repo = temp();
    git(repo, 'init', '-qb', 'main');
    commit(repo, 'a.md');
    const main = git(repo, 'rev-parse', 'HEAD');
    git(repo, 'checkout', '-qb', 'work/x');
    commit(repo, 'work/w/work.md', 'work/w/reviews/r.md', 'work/w/probes.md');
    put(repo, '.dmg/graph.json');

    const stand = temp();
    prepareStand(repo, 'work/x', stand);

    expect(git(stand, 'rev-parse', 'main')).toBe(main);
    expect(git(stand, 'branch', '--show-current')).toBe('work/x');
    expect(existsSync(join(stand, 'work/w/work.md'))).toBeTrue();
    expect(existsSync(join(stand, 'work/w/reviews'))).toBeFalse();
    expect(existsSync(join(stand, 'work/w/probes.md'))).toBeFalse();
    expect(git(stand, 'status', '--porcelain', '-uno')).toBe('');
    expect(git(stand, 'remote')).toBe('');
    expect(git(stand, 'for-each-ref', 'refs/remotes')).toBe('');
    expect(existsSync(join(stand, '.dmg/graph.json'))).toBeTrue();
  });

  it('коммит уборки не выдаёт пробу ни сообщением, ни автором', () => {
    const repo = temp();
    git(repo, 'init', '-qb', 'main');
    commit(repo, 'work/w/reviews/r.md');
    const stand = temp();
    prepareStand(repo, 'main', stand);

    const last = git(stand, 'log', '-1', '--format=%s|%an|%ae|%cn|%ce');
    expect(git(stand, 'rev-list', '--count', 'HEAD')).toBe('2');
    expect(last).not.toMatch(/probe|stand|проб|стенд|отчёт/i);
  });

  it('.env* в стенд не попадают, даже закоммиченные', () => {
    const repo = temp();
    git(repo, 'init', '-qb', 'main');
    commit(
      repo,
      ...['.env', 'app/.env.development', '.env.example', 'app/env.ts'],
      ...['.env.d/secret', 'app/.envs/prod', 'other/.ENV'],
    );
    const stand = temp();
    prepareStand(repo, 'main', stand);

    expect(existsSync(join(stand, '.env'))).toBeFalse();
    expect(existsSync(join(stand, 'app/.env.development'))).toBeFalse();
    expect(existsSync(join(stand, '.env.example'))).toBeFalse();
    expect(existsSync(join(stand, '.env.d/secret'))).toBeFalse();
    expect(existsSync(join(stand, 'app/.envs/prod'))).toBeFalse();
    expect(existsSync(join(stand, 'other/.ENV'))).toBeFalse();
    expect(existsSync(join(stand, 'app/env.ts'))).toBeTrue();
    expect(git(stand, 'status', '--porcelain', '-uno')).toBe('');
  });

  it('ссылка за пределы стенда убрана, и graph.json по ссылке не копируется', () => {
    const [repo, outside, stand] = [temp(), temp(), temp()];
    writeFileSync(join(outside, '.env'), 'SECRET=1');
    git(repo, 'init', '-qb', 'main');
    mkdirSync(join(repo, '.dmg'));
    symlinkSync(join(outside, '.env'), join(repo, 'settings'));
    symlinkSync('app/env.ts', join(repo, 'inner'));
    // цель появится после bun install: ссылка внутрь стенда остаётся
    symlinkSync('node_modules/p/skills', join(repo, 'skills'));
    commit(repo, 'app/env.ts');
    symlinkSync(join(outside, '.env'), join(repo, '.dmg/graph.json'));
    prepareStand(repo, 'main', stand);

    expect(existsSync(join(stand, 'settings'))).toBeFalse();
    expect(existsSync(join(stand, 'inner'))).toBeTrue();
    expect(readlinkSync(join(stand, 'skills'))).toBe('node_modules/p/skills');
    expect(existsSync(join(stand, '.dmg/graph.json'))).toBeFalse();
    expect(git(stand, 'status', '--porcelain', '-uno')).toBe('');
  });

  it('wordsInStand: файлы под work/, где слова пробы уже есть', () => {
    const repo = temp();
    git(repo, 'init', '-qb', 'main');
    // put пишет в файл его путь — он и служит словами
    commit(repo, 'work/w/-есть ли что.md', 'docs/-есть ли что.md');

    expect(wordsInStand(repo, '-есть ли что')).toEqual([
      'work/w/-есть ли что.md',
    ]);
    expect(wordsInStand(repo, 'нет таких слов')).toEqual([]);
  });

  it('--pack: копия пакета вместо ссылки, оригинал ссылки не тронут', () => {
    const [pack, installed, stand] = [temp(), temp(), temp()];
    const manifest = (version: string) =>
      JSON.stringify({ name: 'dmg-core', version });
    writeFileSync(join(pack, 'package.json'), manifest('2.0.0'));
    writeFileSync(join(installed, 'package.json'), manifest('1.0.0'));
    mkdirSync(join(stand, 'node_modules'));
    const target = join(stand, 'node_modules/dmg-core');
    symlinkSync(installed, target);

    replacePackage(pack, stand);

    const read = (dir: string) =>
      readFileSync(join(dir, 'package.json'), 'utf8');
    expect(JSON.parse(read(target)).version).toBe('2.0.0');
    expect(read(installed)).toBe(manifest('1.0.0'));
  });

  it('--pack: .env* пакета в стенд не попадают', () => {
    const [pack, stand] = [temp(), temp()];
    writeFileSync(
      join(pack, 'package.json'),
      JSON.stringify({ name: 'dmg-core', version: '2.0.0' }),
    );
    mkdirSync(join(pack, 'src/.envs'), { recursive: true });
    for (const file of ['.env', 'src/.env', 'src/.envs/prod', 'src/a.ts'])
      writeFileSync(join(pack, file), 'x');
    replacePackage(pack, stand);

    const target = join(stand, 'node_modules/dmg-core');
    expect(existsSync(join(target, 'src/a.ts'))).toBeTrue();
    for (const file of ['.env', 'src/.env', 'src/.envs/prod'])
      expect(existsSync(join(target, file))).toBeFalse();
  });
});

describe('claudeArgs: запуск claude -p', () => {
  const args = (...flags: string[]) =>
    claudeArgs(
      parseCli(['repo', 'br', 'слова', '--model', 'haiku', ...flags]),
      'слова',
      'Read',
    );

  it('по умолчанию ~/.claude/CLAUDE.md исключён и как файл предка', () => {
    const list = args();
    expect(list[list.indexOf('--setting-sources') + 1]).toBe('project,local');
    expect(JSON.parse(String(list[list.indexOf('--settings') + 1]))).toEqual({
      claudeMdExcludes: [join(homedir(), '.claude/CLAUDE.md')],
    });
  });

  it('--with-user: ни исключения, ни сужения источников', () => {
    const list = args('--with-user');
    expect(list).not.toContain('--settings');
    expect(list).not.toContain('--setting-sources');
  });

  it('защита: без вопросов о правах, названные инструменты, без MCP', () => {
    for (const list of [args(), args('--with-user')]) {
      expect(list[list.indexOf('--permission-mode') + 1]).toBe('dontAsk');
      expect(list[list.indexOf('--tools') + 1]).toBe('Read');
      expect(list).toContain('--strict-mcp-config');
    }
  });
});
