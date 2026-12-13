import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MarkdownDoc } from './docs/markdown-doc';
import type { DocsResult } from './docs-command.types';

/** Ошибка ввода или состояния репо: сообщение — пользователю. */
class ReleaseTreeError extends Error {}
/** Ошибка ввода: код 2 и справка. */
class ReleaseTreeArgsError extends Error {}

/** Журнал выпусков в корне репо пакета */
const JOURNAL = 'CHANGELOG.md';
/** Раздел журнала: строки будущего выпуска */
const PENDING = 'Готовится';
/** Заголовок раздела версии: `## [X.Y.Z] — дата` */
const VERSION_RE = /^\[([^\]]+)\]/;

type Args = {
  readonly rev: string;
  readonly branch: string | undefined;
  readonly verify: string | undefined;
};

/**
 * Команда `dmg-core release-tree [<rev>] [--branch <имя>] [--verify <ref>]`
 * (D-132): коммит выпуска для поставки по git. Bun ставит из git всё дерево
 * тега, не применяя `files`; поэтому тег ставится на коммит, дерево которого —
 * содержимое `bun pm pack` коммита `<rev>` (по умолчанию `HEAD`). Родители:
 * прошлый выпуск (ветка `release`, а без неё `origin/release`) и `<rev>`.
 * Печатает sha; ветка двигается только с `--branch` — и только если журнал
 * `CHANGELOG.md` коммита готов (D-138): верхний раздел версии равен версии
 * пакета и не пуст, «Готовится» пуст; текст раздела идёт в сообщение коммита
 * выпуска.
 * `--verify` сверяет дерево коммита выпуска с пересборкой из его последнего
 * родителя.
 * Работает в `cwd` — корне репо пакета; пакет проекта не нужен.
 * @see src/cli/main-release-tree.test.ts
 */
export class ReleaseTreeCommand {
  private cwd: string;

  /** `cwd` — любой каталог репо пакета: работаем от корня репо. */
  constructor(start: string) {
    this.cwd = start;
  }

  async run(argv: readonly string[]): Promise<DocsResult> {
    try {
      const args = this.parse(argv);
      this.cwd = this.git(['rev-parse', '--show-toplevel']);
      if (args.verify !== undefined) return await this.verify(args.verify);
      return await this.release(args);
    } catch (error) {
      if (error instanceof ReleaseTreeArgsError) {
        return { ok: false, usage: true, messages: [error.message] };
      }
      if (error instanceof ReleaseTreeError) {
        return { ok: false, messages: [error.message] };
      }
      throw error;
    }
  }

  private parse(argv: readonly string[]): Args {
    let rev = 'HEAD';
    let branch: string | undefined;
    let verify: string | undefined;
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i] as string;
      if (arg === '--branch' || arg === '--verify') {
        const value = argv[++i];
        if (value === undefined || value.startsWith('--')) {
          throw new ReleaseTreeArgsError(`${arg}: нужно значение`);
        }
        if (arg === '--branch') branch = value;
        else verify = value;
      } else if (arg.startsWith('--')) {
        throw new ReleaseTreeArgsError(`release-tree: неизвестный флаг ${arg}`);
      } else {
        rev = arg;
      }
    }
    return { rev, branch, verify };
  }

  private async release(args: Args): Promise<DocsResult> {
    const main = this.git(['rev-parse', '--verify', `${args.rev}^{commit}`]);
    const { tree, version } = await this.packTree(main);
    const notes =
      args.branch === undefined ? undefined : this.notes(main, version);
    const previous = this.previous(args.branch ?? 'release');
    const parents = [...new Set([previous, main])].filter(
      (p) => p !== undefined,
    );
    const commit = this.git([
      'commit-tree',
      tree,
      ...parents.flatMap((p) => ['-p', p]),
      '-m',
      notes ? `release v${version}\n\n${notes}` : `release v${version}`,
    ]);
    if (args.branch !== undefined) this.moveBranch(args.branch, commit);
    return { ok: true, messages: [], out: [commit] };
  }

  /**
   * Текст раздела версии журнала коммита: журнал есть, «Готовится» пуст,
   * верхний раздел версии — версия пакета и не пуст; иначе отказ с подсказкой.
   */
  private notes(commit: string, version: string): string {
    const heading = `«## [${version}] — <дата>»`;
    const text = this.tryGit(['show', `${commit}:${JOURNAL}`]);
    if (text === undefined) {
      throw new ReleaseTreeError(
        `${JOURNAL}: нет файла в коммите выпуска — заведи журнал выпусков с разделом ${heading}`,
      );
    }
    const sections = this.sections(text);
    const pending = sections.find(
      ({ title }) => title === PENDING || title.startsWith(`${PENDING} `),
    );
    if (pending && pending.body !== '') {
      throw new ReleaseTreeError(
        `${JOURNAL}: раздел «${PENDING}» не пуст — перенеси его строки в раздел версии ${heading}`,
      );
    }
    const top = sections.find(({ title }) => VERSION_RE.test(title));
    const found = top && VERSION_RE.exec(top.title)?.[1];
    if (!top || found === undefined) {
      throw new ReleaseTreeError(
        `${JOURNAL}: нет раздела версии — добавь ${heading}`,
      );
    }
    if (found !== version) {
      throw new ReleaseTreeError(
        `${JOURNAL}: верхний раздел версии — [${found}], версия пакета — ${version}: верхним должен стоять раздел ${heading} — добавь его или поправь version в package.json`,
      );
    }
    if (top.body === '') {
      throw new ReleaseTreeError(
        `${JOURNAL}: раздел версии [${version}] пуст — впиши строки изменений выпуска`,
      );
    }
    return top.body;
  }

  /** Разделы журнала: заголовок `##` вне блока кода и текст до следующего */
  private sections(text: string): { title: string; body: string }[] {
    const doc = new MarkdownDoc(JOURNAL, text.replace(/\r\n/g, '\n'));
    const lines = doc.lines();
    const heads = doc.headings().filter(({ level }) => level === 2);
    return heads.map((head, i) => {
      const end = heads[i + 1]?.line ?? Number.POSITIVE_INFINITY;
      const body = lines
        .filter(({ line }) => line > head.line && line < end)
        .map((line) => line.text)
        .join('\n')
        .trim();
      return { title: head.text, body };
    });
  }

  /** Ветка выпуска: не `main` и не текущая; обновление — только от прочитанного значения. */
  private moveBranch(branch: string, commit: string): void {
    const current = this.tryGit(['symbolic-ref', '--short', '-q', 'HEAD']);
    if (branch === current || branch === 'main' || branch === 'master') {
      throw new ReleaseTreeError(
        `--branch ${branch}: ветка разработки, коммит выпуска ей не кладут (нужна отдельная, обычно release)`,
      );
    }
    const old = this.tryGit([
      'rev-parse',
      '--verify',
      '-q',
      `refs/heads/${branch}`,
    ]);
    this.git([
      'update-ref',
      `refs/heads/${branch}`,
      commit,
      old ?? '0000000000000000000000000000000000000000',
    ]);
  }

  private async verify(ref: string): Promise<DocsResult> {
    const commit = this.git(['rev-parse', '--verify', `${ref}^{commit}`]);
    const parents = this.git(['rev-list', '--parents', '-n1', commit])
      .split(' ')
      .slice(1);
    const main = parents.at(-1);
    if (main === undefined) {
      throw new ReleaseTreeError(`${ref}: у коммита нет родителей (не выпуск)`);
    }
    const { tree } = await this.packTree(main);
    const actual = this.git(['rev-parse', `${commit}^{tree}`]);
    if (tree !== actual) {
      throw new ReleaseTreeError(
        `${ref}: дерево не совпадает с bun pm pack коммита ${main.slice(0, 12)} — последнего родителя (ждали коммит выпуска: родитель — коммит main)`,
      );
    }
    return { ok: true, messages: [`${ref}: дерево выпуска — bun pm pack`] };
  }

  /** Прошлый выпуск: локальная ветка и `origin/<ветка>` — та, что дальше по истории. */
  private previous(branch: string): string | undefined {
    const local = this.tryGit([
      'rev-parse',
      '--verify',
      '-q',
      `refs/heads/${branch}`,
    ]);
    const remote = this.tryGit([
      'rev-parse',
      '--verify',
      '-q',
      `refs/remotes/origin/${branch}`,
    ]);
    if (local === undefined || remote === undefined) return local ?? remote;
    const behind = this.tryGit(['merge-base', '--is-ancestor', local, remote]);
    return behind === undefined ? local : remote;
  }

  /** Дерево git по `bun pm pack` коммита; версия — из упакованного package.json. */
  private async packTree(
    commit: string,
  ): Promise<{ tree: string; version: string }> {
    const tmp = await mkdtemp(join(tmpdir(), 'dmg-release-tree-'));
    try {
      const src = join(tmp, 'src');
      const out = join(tmp, 'out');
      await mkdir(src);
      await mkdir(out);
      this.run0(
        ['git', 'archive', '-o', join(tmp, 'src.tar'), commit],
        this.cwd,
      );
      this.run0(['tar', '-xf', join(tmp, 'src.tar'), '-C', src], tmp);
      this.run0(
        ['bun', 'pm', 'pack', '--ignore-scripts', '--destination', tmp],
        src,
      );
      const tarball = new Bun.Glob('*.tgz').scanSync(tmp).next().value;
      if (typeof tarball !== 'string') {
        throw new ReleaseTreeError('bun pm pack не создал архив');
      }
      this.run0(['tar', '-xzf', join(tmp, tarball), '-C', out], tmp);
      const root = join(out, 'package');
      const pkg = JSON.parse(
        await readFile(join(root, 'package.json'), 'utf8'),
      );
      // Временный индекс и рабочее дерево — через `env`: окружение не читаем (ARC-09).
      const git = [
        'env',
        `GIT_DIR=${this.git(['rev-parse', '--absolute-git-dir'])}`,
        `GIT_WORK_TREE=${root}`,
        `GIT_INDEX_FILE=${join(tmp, 'index')}`,
        'git',
        '-c',
        'core.filemode=true',
        '-c',
        'core.autocrlf=false',
        '-c',
        'core.safecrlf=false',
      ];
      this.run0([...git, 'add', '-f', '-A'], root);
      const tree = this.run0([...git, 'write-tree'], root);
      return { tree, version: String(pkg.version) };
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }

  private git(args: readonly string[]): string {
    return this.run0(['git', ...args], this.cwd);
  }

  private tryGit(args: readonly string[]): string | undefined {
    const proc = Bun.spawnSync(['git', ...args], { cwd: this.cwd });
    return proc.exitCode === 0 ? proc.stdout.toString().trim() : undefined;
  }

  private run0(cmd: readonly string[], cwd: string): string {
    let proc: Bun.SyncSubprocess<'pipe', 'pipe'>;
    try {
      proc = Bun.spawnSync([...cmd], { cwd });
    } catch {
      throw new ReleaseTreeError(
        `не запустить ${cmd.find((c) => !c.includes('=') && c !== 'env')}`,
      );
    }
    if (proc.exitCode !== 0) {
      throw new ReleaseTreeError(
        `${cmd
          .filter((c) => !c.includes('='))
          .slice(0, 2)
          .join(
            ' ',
          )}: ${proc.stderr.toString().trim() || `код ${proc.exitCode}`}`,
      );
    }
    return proc.stdout.toString().trim();
  }
}
