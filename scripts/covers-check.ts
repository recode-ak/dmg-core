/**
 * Актуальность документов с `covers:` во front-matter (D-59): пути и шаблоны
 * исходников находят файлы; исходник, закоммиченный позже документа или его
 * сверки (`verified: <sha>` — документ сверен с кодом на этом коммите), —
 * отставание. `bun run docs:covers` в `check` проверяет только пути,
 * `--strict` в гейте релиза (`RELEASING.md`) ещё и блокирует отставание (D-134).
 *
 * Чистые функции над файлами в памяти; диск и время коммитов — в `readCovers`.
 */
import { join, posix } from 'node:path';
import { Glob, spawnSync } from 'bun';
import { type DocFile, readDocs } from './docs-check';

const FRONT_MATTER_RE = /^---\n([\s\S]*?)\n---\n/;
const COVERS_RE = /^covers:\n((?:[ \t]+- .*\n?)*)/m;
const COVERS_KEY_RE = /^covers:/m;
const VERIFIED_RE = /^verified:[ \t]*(\S+)[ \t]*$/m;

export interface CoversReport {
  /** Пути covers без файлов — `check` падает */
  missing: string[];
  /** Исходник менялся позже документа — предупреждение */
  stale: string[];
}

/** Пути и шаблоны из `covers:` front-matter; без front-matter — пусто */
export function coversOf(text: string): string[] {
  const front = FRONT_MATTER_RE.exec(text)?.[1];
  const list = front && COVERS_RE.exec(`${front}\n`)?.[1];
  if (!list) return [];
  return list
    .split('\n')
    .map((line) => line.replace(/^\s*-\s*/, '').trim())
    .filter((path) => path !== '');
}

/**
 * Время `changedAt` и `verifiedAt` — секунды коммита; без истории или коммита —
 * `undefined`. Документ свеж с позднего из двух: своей правки и `verified`.
 * Без `changedAt` отставание не считается: `check` без `--strict` его не
 * показывает, а `git log -p` по каждому шаблону — основная цена шага.
 */
export function checkCovers(
  docs: readonly DocFile[],
  exists: (pattern: string) => boolean,
  changedAt: ((pattern: string) => number | undefined) | undefined,
  verifiedAt: (sha: string) => number | undefined,
): CoversReport {
  const report: CoversReport = { missing: [], stale: [] };
  for (const doc of docs) {
    const patterns = coversOf(doc.text);
    const front = FRONT_MATTER_RE.exec(doc.text)?.[1] ?? '';
    const sha = VERIFIED_RE.exec(front)?.[1];
    const shaTime = sha === undefined ? undefined : verifiedAt(sha);
    if (sha !== undefined && shaTime === undefined) {
      report.missing.push(`${doc.path}: verified — нет коммита ${sha}`);
    }
    const editTime = changedAt?.(doc.path);
    const docTime =
      editTime === undefined ? undefined : Math.max(editTime, shaTime ?? 0);
    if (patterns.length === 0 && COVERS_KEY_RE.test(front)) {
      report.missing.push(
        `${doc.path}: covers — не разобран, нужен список строк «  - путь»`,
      );
    }
    for (const pattern of patterns) {
      if (!exists(pattern)) {
        report.missing.push(`${doc.path}: covers — нет файлов ${pattern}`);
        continue;
      }
      if (changedAt === undefined) continue;
      const srcTime = changedAt(pattern);
      if (docTime !== undefined && srcTime !== undefined && srcTime > docTime) {
        report.stale.push(`${doc.path}: ${pattern} менялся позже документа`);
      }
    }
  }
  return report;
}

// Не код: пустая строка и строка, начатая с `//`, `/*` или `*` (тело и конец
// JSDoc), без кода после `*/`. Допущение: строка кода с `*` в начале
// (генератор, продолжение умножения) считается комментарием.
function isCodeLine(line: string): boolean {
  const text = line.trim();
  if (text === '') return false;
  if (!/^(\/\/|\/\*|\*)/.test(text)) return true;
  return !text.startsWith('//') && /\*\/\s*\S/.test(text);
}

/**
 * Время последнего коммита, менявшего код, по выводу
 * `git log --format=@%ct -p -U0` (новые первыми). Коммиты только с
 * комментариями и пустыми строками пропускаются: стрижка JSDoc не делает
 * документ устаревшим.
 */
export function lastCodeChangeAt(log: string): number | undefined {
  let time: number | undefined;
  let inHunk = false;
  for (const line of log.split('\n')) {
    if (line.startsWith('@') && !line.startsWith('@@')) {
      time = Number(line.slice(1));
      inHunk = false;
    } else if (line.startsWith('diff --git')) {
      inHunk = false;
    } else if (line.startsWith('@@')) {
      inHunk = true;
    } else if (inHunk && /^[+-]/.test(line) && isCodeLine(line.slice(1))) {
      return time;
    }
  }
  return undefined;
}

/** Код выхода `docs:covers`: путь без файлов — всегда 1, отставание — 1 только со `--strict` */
export function exitCode(report: CoversReport, strict: boolean): 0 | 1 {
  if (report.missing.length > 0) return 1;
  return strict && report.stale.length > 0 ? 1 : 0;
}

/**
 * Документы, чьи `covers` совпали с путями: файл — по шаблону, каталог — если
 * covers внутри него. Префикс до `dmg-core/` (`node_modules`, репо) отрезается.
 */
export function impactOf(
  docs: readonly DocFile[],
  paths: readonly string[],
): string[] {
  const rel = paths.map((p) =>
    p
      .replace(/^.*?dmg-core\//, '')
      .replace(/^\.\//, '')
      .replace(/\/$/, ''),
  );
  return docs
    .filter((doc) =>
      coversOf(doc.text).some((pattern) => {
        const glob = new Glob(pattern);
        return rel.some(
          (path) => glob.match(path) || pattern.startsWith(`${path}/`),
        );
      }),
    )
    .map((doc) => doc.path);
}

const HEADING_RE = /^(#{1,6})\s+(.*)$/;
export const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
/** Пометка документа в сдаче: «обновлён», «не затронут» (словоформы); «не обновлён» — нет */
const VERDICT_RE = /(?<!\p{L})(?<!не\s)(?:обновл[её]н|не затронут)/iu;
/** Перед путём от корня — только `./` или `../` (ссылка markdown) */
const RELATIVE_RE = /(?:^|[^\w./-])(?:\.{1,2}\/)+$/;

/** Строка `line` с оградой `mark` закрывает открытую `fence`: тот же знак, не короче, ничего больше */
export function closesFence(
  fence: string,
  mark: string | undefined,
  line: string,
): boolean {
  return (
    mark !== undefined &&
    mark[0] === fence[0] &&
    mark.length >= fence.length &&
    line.trim() === mark
  );
}

/**
 * Разделы «Сдача» брифа — от заголовка с «Сдача» до заголовка того же уровня
 * или выше, вне блоков кода (закрывает ограда того же знака не короче, CRLF
 * читается); разделов нет — undefined (В2, D-152).
 */
export function handoverSections(text: string): string | undefined {
  const sections = handoverList(text);
  return sections.length === 0
    ? undefined
    : sections.flat().join('\n').trimEnd();
}

/** Последний раздел «Сдача»: в нём — итоговые места правки (D-161) */
export function lastHandover(text: string): string | undefined {
  return handoverList(text).at(-1)?.join('\n').trimEnd();
}

function handoverList(text: string): string[][] {
  const sections: string[][] = [];
  let level: number | undefined;
  let fence: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    const mark = FENCE_RE.exec(line)?.[1];
    if (mark && fence === undefined) fence = mark;
    else if (fence !== undefined && closesFence(fence, mark, line)) {
      fence = undefined;
      if (level !== undefined) sections.at(-1)?.push(line);
      continue;
    }
    const heading = fence === undefined ? HEADING_RE.exec(line) : null;
    if (heading) {
      const depth = (heading[1] ?? '').length;
      if (level !== undefined && depth <= level) level = undefined;
      if (level === undefined && (heading[2] ?? '').includes('Сдача')) {
        level = depth;
        sections.push([]);
      }
    }
    if (level !== undefined) sections.at(-1)?.push(line);
  }
  return sections;
}

/**
 * Документы `impacted`, которые разделы «Сдача» текста `handover` не называют
 * строкой с путём от корня пакета и пометкой «обновлён» или «не затронут»
 * (В2, D-152).
 */
export function unnamedImpact(
  impacted: readonly string[],
  handover: string,
): string[] {
  const lines = (handoverSections(handover) ?? '').split('\n');
  return impacted.filter(
    (path) =>
      !lines.some((line) => namesPath(line, path) && VERDICT_RE.test(line)),
  );
}

/** Пути фазы, после правки которых гоняется `bun run e2e` (`AGENTS.md`): CLI, каркас `init` и что он импортирует, поставка */
const E2E_DIRS = ['src/cli/', 'src/gen/', 'biome-plugins/'];
const E2E_FILES = new Set([
  'package.json',
  'scripts/consumer-e2e.sh',
  'scripts/consumer-check.ts',
]);
const E2E_RUN_RE = /bun run e2e/;
/** Итог прогона в строке: слово, без регистра, «ё» = «е» */
const E2E_OUTCOME_RE =
  /зел[её]н|красн|прош[её]л|упал|(?<![\w-])ok(?![\w-])|код \d+|не запущен/iu;

/**
 * Путь фазы, который требует строку `bun run e2e` с итогом в разделах
 * «Сдача» текста `handover` (первый по порядку), если строки нет;
 * `undefined` — строка есть или не нужна. Строки в ограде кода — не строки
 * сдачи (DISC-83, D-160).
 */
export function e2eMissing(
  paths: readonly string[],
  handover: string,
): string | undefined {
  const needs = paths.find(
    (path) =>
      E2E_FILES.has(path) || E2E_DIRS.some((dir) => path.startsWith(dir)),
  );
  if (needs === undefined) return undefined;
  let fence: string | undefined;
  for (const line of (handoverSections(handover) ?? '').split('\n')) {
    const mark = FENCE_RE.exec(line)?.[1];
    if (mark && fence === undefined) {
      fence = mark;
      continue;
    }
    if (fence !== undefined) {
      if (closesFence(fence, mark, line)) fence = undefined;
      continue;
    }
    if (E2E_RUN_RE.test(line) && E2E_OUTCOME_RE.test(line)) return undefined;
  }
  return needs;
}

/** Строка называет путь целиком: не часть другого пути; `./`, `../` перед ним — можно */
function namesPath(line: string, path: string): boolean {
  let at = line.indexOf(path);
  while (at !== -1) {
    const next = line[at + path.length] ?? '';
    const head = line.slice(0, at);
    const before = head.at(-1) ?? '';
    const bare = !/[\w./-]/.test(before) || RELATIVE_RE.test(head);
    if (!/[\w./-]/.test(next) && bare) return true;
    at = line.indexOf(path, at + 1);
  }
  return false;
}

/** Вызов git с аргументами: успех, код выхода (`null` — прерван), stdout, stderr */
export type GitRun = (args: readonly string[]) => {
  ok: boolean;
  code: number | null;
  out: string;
  err: string;
};

/** Аргументы `docs:impact --check <файл> --base <ref>` в любом порядке; неверный вызов — undefined */
export function checkArgs(
  args: readonly string[],
): { file: string; base: string } | undefined {
  let file: string | undefined;
  let base: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (arg === '--check') continue;
    if (arg === '--base') {
      base = args[++i];
      if (base === undefined || base.startsWith('--')) return undefined;
    } else if (arg.startsWith('--') || file !== undefined) return undefined;
    else file = arg;
  }
  return file !== undefined && base !== undefined ? { file, base } : undefined;
}

/**
 * Пути фазы: рабочее дерево против `base` без переименований (старый и новый
 * путь) и новые файлы вне git; отказ — сообщение (В2, D-152).
 */
export function phasePaths(
  base: string,
  git: GitRun,
): { paths: string[] } | { error: string } {
  if (!git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`]).ok) {
    return { error: `нет коммита ${base}: --base — коммит до фазы` };
  }
  const diff = git(['diff', '--name-only', '--no-renames', base]);
  if (!diff.ok) return { error: `git diff ${base}: ${diff.err.trim()}` };
  const fresh = git(['ls-files', '--others', '--exclude-standard']);
  if (!fresh.ok) return { error: `git ls-files: ${fresh.err.trim()}` };
  const paths = `${diff.out}\n${fresh.out}`
    .split('\n')
    .map((path) => path.trim())
    .filter((path) => path !== '');
  return { paths };
}

/**
 * Документы с `covers:`, поиск файлов по шаблону и время коммитов git пакета
 * с корнем `root`. Время — дата коммита: незакоммиченное не видно, rebase и
 * правка опечатки в документе сдвигают её. У исходников — последний коммит,
 * менявший код (`lastCodeChangeAt`), без тестов: новый тест поведение не меняет.
 */
export function readCovers(root: string) {
  const docs = readDocs(root).files.filter(
    (f) =>
      !posix.basename(f.path).startsWith('_') &&
      COVERS_KEY_RE.test(FRONT_MATTER_RE.exec(f.text)?.[1] ?? ''),
  );
  const exists = (pattern: string) => {
    for (const _ of new Glob(pattern).scanSync({ cwd: root })) return true;
    return false;
  };
  const changedAt = (pattern: string) => {
    if (!pattern.endsWith('.md')) {
      const git = spawnSync(
        [
          'git',
          'log',
          '--format=@%ct',
          '-p',
          '-U0',
          '--no-color',
          '--',
          `:(glob)${pattern}`,
          ':(exclude,glob)**/*.test.ts',
        ],
        { cwd: root },
      );
      return git.success ? lastCodeChangeAt(git.stdout.toString()) : undefined;
    }
    const git = spawnSync(
      ['git', 'log', '-1', '--format=%ct', '--', `:(glob)${pattern}`],
      { cwd: root },
    );
    const out = git.success ? git.stdout.toString().trim() : '';
    return out === '' ? undefined : Number(out);
  };
  const verifiedAt = (sha: string) => {
    const git = spawnSync(
      ['git', 'log', '-1', '--format=%ct', `${sha}^{commit}`, '--'],
      { cwd: root },
    );
    const out = git.success ? git.stdout.toString().trim() : '';
    return out === '' ? undefined : Number(out);
  };
  return { docs, exists, changedAt, verifiedAt };
}

/** Отчёт шага: `check` — только пути, `--strict` (гейт выпуска) — ещё отставание (D-134) */
export function coversReport(
  input: ReturnType<typeof readCovers>,
  strict: boolean,
): CoversReport {
  const { docs, exists, changedAt, verifiedAt } = input;
  return checkCovers(docs, exists, strict ? changedAt : undefined, verifiedAt);
}

if (import.meta.main) {
  const strict = process.argv.includes('--strict');
  const report = coversReport(readCovers(join(import.meta.dir, '..')), strict);
  for (const line of report.missing) console.error(`error: ${line}`);
  for (const line of report.stale) console.warn(`warn: ${line}`);
  process.exit(exitCode(report, strict));
}
