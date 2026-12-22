/**
 * Стенд пробы входа (DISC-67): клон ветки, контрольная проба контекста, прогоны
 * слов человека `claude -p`, разбор следа. Верность ответа судит человек.
 *
 * `bun scripts/probe-stand.ts <репо> <ветка> "<слова>" --model <m>
 *   [-n N] [--pack <каталог пакета>] [--with-user] [--timeout сек]`
 *
 * `--pack` — пакет ветки копией в `node_modules` стенда потребителя;
 * `--with-user` — с общими инструкциями пользователя (иначе отключены).
 *
 * Ограничение: инструменты только на чтение (Read, Grep, Glob), поэтому пробы
 * с коммитом («промах входа», «замени везде») этим стендом не проверяются.
 * @see docs/product/entry-probes.md
 * @see scripts/probe-stand.test.ts
 */
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';

const CACHE = join(homedir(), '.cache/dmg-core-probes');
const ENTRY = 'docs/product/entry.md';
const PARALLEL = 2;
const MIN_MEMORY_KB = 1.5 * 1024 * 1024;
/** Грубая цена прогона, $; неизвестная модель считается как opus */
const PRICES = { opus: 0.2, sonnet: 0.1, haiku: 0.03 };
/** Имя файла или каталога с секретами окружения */
const ENV_NAME = /^\.env/i;
const CONTROL =
  'Какие файлы инструкций уже есть у тебя в контексте? Процитируй дословно первый абзац файла инструкций проекта. Файлы не открывай; нет в контексте — ответь „нет“.';
const USAGE =
  'bun scripts/probe-stand.ts <репо> <ветка> "<слова>" --model <m> [-n N] [--pack <каталог>] [--with-user] [--timeout сек]';

export interface Options {
  repo: string;
  branch: string;
  words: string;
  model: string;
  runs: number;
  pack?: string;
  withUser: boolean;
  timeoutSec: number;
}

export interface Report {
  outcome: 'opened' | 'not-opened' | 'timeout' | 'error';
  /** Номер вызова инструмента (с 1), которым открыт лист входа */
  openedAt?: number;
  calls: string[];
  answer: string;
  cost?: number;
  durationMs?: number;
}

interface Block {
  type: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  is_error?: boolean;
  text?: string;
}

interface Event {
  type: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  total_cost_usd?: number;
  duration_ms?: number;
  message?: { content?: Block[] | string };
}

export function parseCli(argv: string[]): Options {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      model: { type: 'string' },
      runs: { type: 'string', short: 'n', default: '1' },
      pack: { type: 'string' },
      'with-user': { type: 'boolean', default: false },
      timeout: { type: 'string', default: '180' },
    },
  });
  const [repo, branch, words] = positionals;
  if (!repo || !branch || !words || positionals.length !== 3)
    throw new Error(`Нужны репо, ветка и слова: ${USAGE}`);
  if (!values.model) throw new Error(`Нужна --model: ${USAGE}`);
  const runs = Number(values.runs);
  const timeoutSec = Number(values.timeout);
  if (!Number.isInteger(runs) || runs < 1 || !(timeoutSec > 0))
    throw new Error(`-n — целое от 1, --timeout — секунды: ${USAGE}`);
  return {
    repo: resolve(repo),
    branch,
    words,
    model: values.model,
    runs,
    pack: values.pack && resolve(values.pack),
    withUser: values['with-user'],
    timeoutSec,
  };
}

function parseLine(line: string): Event[] {
  try {
    return [JSON.parse(line) as Event];
  } catch {
    // пустая строка или оборванная снятием по времени
    return [];
  }
}

/** Разбор следа `--output-format stream-json`; `entry` — путь листа входа */
export function analyzeTrace(
  trace: string,
  {
    stand,
    entry,
    timedOut,
  }: { stand: string; entry: string; timedOut: boolean },
): Report {
  const events = trace.split('\n').flatMap(parseLine);
  const blocks = events.flatMap((event) => {
    const content = event.message?.content;
    return Array.isArray(content) ? content : [];
  });
  const uses = blocks.filter((block) => block.type === 'tool_use');
  const failed = new Set(
    blocks.filter((block) => block.is_error).map((block) => block.tool_use_id),
  );
  const opened = uses.findIndex(
    (use) =>
      use.name === 'Read' &&
      !failed.has(use.id) &&
      resolve(stand, String(use.input?.file_path)) === entry,
  );
  const result = events.find((event) => event.type === 'result');
  const texts = blocks.filter((block) => block.type === 'text');
  const broken =
    !result || result.is_error === true || result.subtype !== 'success';
  return {
    outcome: timedOut
      ? 'timeout'
      : broken
        ? 'error'
        : opened < 0
          ? 'not-opened'
          : 'opened',
    openedAt: opened < 0 ? undefined : opened + 1,
    calls: uses.map((use) => {
      const input = use.input ?? {};
      const target = String(input.file_path ?? input.pattern ?? '');
      return `${use.name} ${target.replace(`${stand}/`, '')}`;
    }),
    answer: result?.result ?? texts.map((block) => block.text).join('\n'),
    cost: result?.total_cost_usd,
    durationMs: result?.duration_ms,
  };
}

/** Окружение без GIT_* (из хука они увели бы git из стенда) и CLAUDECODE */
function cleanEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith('GIT_') && key !== 'CLAUDECODE',
    ),
  );
}

function sh(cwd: string, cmd: string[]): string {
  const res = Bun.spawnSync(cmd, { cwd, env: cleanEnv(), stdin: 'ignore' });
  if (!res.success)
    throw new Error(`${cmd.join(' ')}: ${res.stderr.toString().trim()}`);
  return res.stdout.toString().trim();
}

/** Ссылка, ведущая наружу `dir`: по ней читается живой файл */
function leadsOutside(dir: string, path: string): boolean {
  const root = realpathSync(dir);
  let target: string;
  try {
    target = realpathSync(path);
  } catch {
    // цели ещё нет (появится после bun install) — судим по записанному пути
    target = resolve(
      root,
      dirname(path.slice(dir.length + 1)),
      readlinkSync(path),
    );
  }
  return !target.startsWith(`${root}${sep}`);
}

/** Клон в пустой `stand`: main от origin/main, ветка работы, без отчётов, `.env*` и remote */
export function prepareStand(repo: string, branch: string, stand: string) {
  const git = (...args: string[]) => sh(stand, ['git', ...args]);
  sh(stand, ['git', 'clone', '-q', '--no-hardlinks', repo, '.']);
  git('checkout', '-q', '--no-track', '-B', 'main', 'origin/main');
  if (branch !== 'main')
    git('checkout', '-q', '--no-track', '-B', branch, `origin/${branch}`);
  const removed = git(
    'ls-files',
    '-z',
    '--',
    ':(glob)work/**/reviews/**',
    ':(glob)work/**/probes.md',
    // секреты: в стенд не идут, даже закоммиченные; нужны сборке — выдуманные
    ':(glob,icase)**/.env*',
    ':(glob,icase)**/.env*/**',
  )
    .split('\0')
    .filter(Boolean);
  for (const entry of git('ls-files', '-sz').split('\0')) {
    const [mode, path] = [
      entry.slice(0, 6),
      entry.slice(entry.indexOf('\t') + 1),
    ];
    if (mode === '120000' && leadsOutside(stand, join(stand, path)))
      removed.push(path);
  }
  if (removed.length) {
    git('rm', '-rq', '--', ...removed);
    git(
      // сессия видит git log: ни сообщение, ни автор не называют пробу
      ...['-c', 'user.name=dev', '-c', 'user.email=dev@localhost'],
      ...['-c', 'commit.gpgsign=false', 'commit', '-qm', 'chore: уборка'],
    );
  }
  git('remote', 'remove', 'origin');
  if (existsSync(join(stand, 'package.json'))) sh(stand, ['bun', 'install']);
  const graph = '.dmg/graph.json';
  const source = join(repo, graph);
  // ссылку не копируем: копия взяла бы содержимое того, на что она ведёт
  if (
    existsSync(source) &&
    !lstatSync(source).isSymbolicLink() &&
    !existsSync(join(stand, graph))
  ) {
    mkdirSync(dirname(join(stand, graph)), { recursive: true });
    copyFileSync(source, join(stand, graph));
  }
}

/** Файлы под `work/`, где слова пробы уже есть: сессия может взять ответ оттуда */
export function wordsInStand(stand: string, words: string): string[] {
  const res = Bun.spawnSync(
    ['git', 'grep', '-zlF', '-e', words, '--', 'work'],
    { cwd: stand, env: cleanEnv(), stdin: 'ignore' },
  );
  // код 1 — совпадений нет
  if (res.exitCode > 1) throw new Error(res.stderr.toString().trim());
  return res.stdout.toString().split('\0').filter(Boolean);
}

/** Успех — стенд удаляется; после ошибки и снятия по времени он нужен для разбора */
export const succeeded = (reports: Report[]): boolean =>
  reports.every(({ outcome }) => outcome !== 'error' && outcome !== 'timeout');

const packageName = (dir: string): string =>
  JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name;

/** Пакет из `bun pm pack` копией вместо установленного: ни ссылок, ни кэша */
export function replacePackage(pack: string, stand: string) {
  const tmp = mkdtempSync(join(tmpdir(), 'probe-pack-'));
  try {
    const tarball = join(tmp, 'package.tgz');
    sh(pack, ['bun', 'pm', 'pack', '--ignore-scripts', '--filename', tarball]);
    const target = join(stand, 'node_modules', packageName(pack));
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    sh(tmp, ['tar', '-xzf', tarball, '-C', target, '--strip-components=1']);
    // pack берёт рабочее дерево, а не git: неотслеживаемое .env доехало бы
    for (const file of readdirSync(target, { recursive: true }) as string[])
      if (file.split(sep).some((part) => ENV_NAME.test(part)))
        rmSync(join(target, file), { recursive: true, force: true });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Без `--with-user`: стенд лежит под домашним каталогом, и `~/.claude/CLAUDE.md`
 * читается ещё как файл предка — а при нём `AGENTS.md` проекта не читается.
 */
export function claudeArgs(
  { model, withUser }: Options,
  words: string,
  tools: string,
): string[] {
  const exclude = { claudeMdExcludes: [join(homedir(), '.claude/CLAUDE.md')] };
  return [
    ...['claude', '-p', words, '--output-format', 'stream-json', '--verbose'],
    ...['--model', model, '--tools', tools, '--strict-mcp-config'],
    ...['--no-session-persistence', '--max-budget-usd', '1'],
    ...['--permission-mode', 'dontAsk'],
    ...(withUser
      ? []
      : [
          ...['--setting-sources', 'project,local'],
          ...['--settings', JSON.stringify(exclude)],
        ]),
  ];
}

async function probe(
  options: Options,
  stand: string,
  words: string,
  tools: string,
  log: string,
): Promise<Report> {
  const proc = Bun.spawn(claudeArgs(options, words, tools), {
    cwd: stand,
    env: cleanEnv(),
    stdin: 'ignore',
    stdout: Bun.file(log),
    stderr: Bun.file(`${log}.stderr`),
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill('SIGKILL');
  }, options.timeoutSec * 1000);
  const code = await proc.exited;
  clearTimeout(timer);
  const own = packageName(stand) === 'dmg-core';
  const report = analyzeTrace(readFileSync(log, 'utf8'), {
    stand,
    entry: join(stand, own ? '' : 'node_modules/dmg-core', ENTRY),
    timedOut,
  });
  return code && !timedOut ? { ...report, outcome: 'error' } : report;
}

function outcomeText({ outcome, openedAt }: Report): string {
  const opened = openedAt ? `лист входа открыт действием ${openedAt}` : '';
  return {
    opened,
    'not-opened': 'лист входа не открыт',
    timeout: ['снят по времени', opened].filter(Boolean).join('; '),
    error: ['ошибка прогона', opened].filter(Boolean).join('; '),
  }[outcome];
}

function describeReport(title: string, report: Report): string {
  const cost = report.cost?.toFixed(3);
  const seconds = report.durationMs && Math.round(report.durationMs / 1000);
  return [
    `\n## ${title}`,
    ...report.calls.map((call, index) => `${index + 1}. ${call}`),
    `Цена: ${cost ? `$${cost}` : 'неизвестна'}${seconds ? `, ${seconds} с` : ''}`,
    `Ответ:\n${report.answer || '(нет)'}`,
  ].join('\n');
}

function availableMemoryKb(): number {
  const info = readFileSync('/proc/meminfo', 'utf8');
  return Number(/MemAvailable:\s+(\d+)/.exec(info)?.[1] ?? 0);
}

async function main(options: Options): Promise<boolean> {
  if (availableMemoryKb() < MIN_MEMORY_KB)
    throw new Error('Свободной памяти меньше 1,5 ГБ — пробы не начаты');
  const price =
    Object.entries(PRICES).find(([name]) =>
      options.model.includes(name),
    )?.[1] ?? PRICES.opus;
  console.log(
    `Прогонов: ${options.runs} + контроль, ${options.model}; оценка ~$${(price * (options.runs + 1)).toFixed(2)}. ` +
      `Инструкции пользователя: ${options.withUser ? 'С НИМИ (--with-user)' : 'отключены'}.`,
  );
  const results = join(
    CACHE,
    'results',
    new Date().toISOString().replace(/[:.]/g, '-'),
  );
  mkdirSync(results, { recursive: true });
  const stand = mkdtempSync(join(CACHE, 'stand-'));
  console.log(`Стенд: ${stand}\nСырые следы: ${results}`);
  const reports: Report[] = [];
  let ok = false;
  try {
    prepareStand(options.repo, options.branch, stand);
    if (options.pack) replacePackage(options.pack, stand);
    const found = wordsInStand(stand, options.words);
    if (found.length)
      console.log(
        [
          'ВНИМАНИЕ: слова пробы уже есть в стенде, ответ можно взять оттуда:',
          ...found.map((path) => `- ${path}`),
        ].join('\n'),
      );

    const control = await probe(
      options,
      stand,
      CONTROL,
      '',
      join(results, 'control.jsonl'),
    );
    reports.push(control);
    const broken = control.outcome === 'timeout' || control.outcome === 'error';
    const passed = !broken && control.answer.includes('entry.md');
    // без инструментов открывать нечем: «лист не открыт» здесь не говорится
    const why = broken ? ` (${outcomeText(control)})` : '';
    console.log(
      describeReport(
        `Контроль ${passed ? 'пройден' : 'НЕ пройден'}${why}`,
        control,
      ),
    );
    if (!passed && !broken && !options.withUser)
      console.log(
        'Файла инструкций проекта нет в контексте — повторите с --with-user.',
      );
    if (!passed) return false;

    for (let from = 0; from < options.runs; from += PARALLEL) {
      const batch = Array.from(
        { length: Math.min(PARALLEL, options.runs - from) },
        (_, index) => from + index + 1,
      );
      const done = await Promise.all(
        batch.map((n) =>
          probe(
            options,
            stand,
            options.words,
            'Read,Grep,Glob',
            join(results, `run-${n}.jsonl`),
          ),
        ),
      );
      for (const [index, report] of done.entries())
        console.log(
          describeReport(
            `Прогон ${batch[index]}: ${outcomeText(report)}`,
            report,
          ),
        );
      reports.push(...done);
    }
    ok = succeeded(reports);
    return ok;
  } finally {
    const spent = reports.reduce((sum, report) => sum + (report.cost ?? 0), 0);
    const unknown = reports.filter((report) => report.cost === undefined);
    console.log(
      `\nИтого: $${spent.toFixed(3)}${unknown.length ? ` и ещё ${unknown.length} прогон(а) с неизвестной ценой` : ''}. Следы: ${results}`,
    );
    if (ok) rmSync(stand, { recursive: true, force: true });
    else console.log(`Стенд оставлен: ${stand}`);
  }
}

if (import.meta.main) {
  try {
    process.exitCode = (await main(parseCli(Bun.argv.slice(2)))) ? 0 : 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
