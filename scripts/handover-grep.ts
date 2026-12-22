/**
 * Повтор `git grep` из последней «Сдачи» (D-161): команда разбирается в argv
 * без оболочки, по белому списку, и каждое найденное место должно быть названо
 * в той же сдаче `путь:строка`.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'bun';
import { closesFence, type GitRun } from './covers-check';

const TIMEOUT_MS = 10_000;
const MAX_BUFFER = 16 * 1024 * 1024;

/** git в каталоге `root` */
export function gitIn(root: string): GitRun {
  return (args) => {
    const proc = spawnSync(['git', ...args], {
      cwd: root,
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_BUFFER,
    });
    return {
      ok: proc.success,
      code: proc.exitCode,
      out: proc.stdout.toString(),
      err: proc.stderr.toString(),
    };
  };
}

const COMMAND_RE = /^git\s+grep\s+(.*)$/s;
/** Приглашение оболочки перед командой */
const PROMPT_RE = /^\$\s+/;
/** Ограда с любым отступом: во вложенном пункте он 4 и больше */
const FENCE_RE = /^\s*(`{3,}|~{3,})/;
/** Похоже на команду: за `git grep` — флаг или кавычка */
const STRAY_RE = /git\s+grep\s+[-'"]/;
/** Строка вывода `путь:12:текст` */
const OUTPUT_RE = /^\s*[^`'":]+:\d+:.*$/gm;
/** Голое `git grep …` — упоминание, не команда */
const MENTION_RE = /^(?:…|\.\.\.)?$/;

/** Текст — команда `git grep` с аргументами */
function isCommand(text: string): boolean {
  const args = COMMAND_RE.exec(text)?.[1];
  return args !== undefined && !MENTION_RE.test(args.trim());
}

/** Начало блока, через который inline-код не проходит: пункт, заголовок, строка таблицы */
const BLOCK_START_RE = /^\s*(?:[-*+]\s|\d+[.)]\s|#{1,6}\s|\|)/;
/** Inline-код: пара серий обратных кавычек одной длины */
const CODE_RE = /(?<!`)(`+)(?!`)([\s\S]*?)(?<!`)\1(?!`)/g;

/** Команды абзаца и абзац без них */
function inlineCommands(block: string, commands: string[]): string {
  return block.replace(CODE_RE, (span, _ticks, body: string) => {
    if (body.split('\n').length > 2) return span;
    const text = body
      .replace(/\n[ \t]*/g, ' ')
      .trim()
      .replace(PROMPT_RE, '');
    if (!isCommand(text)) return span;
    commands.push(text);
    return ' ';
  });
}

/**
 * Команды `git grep` раздела — inline-код (не более одного переноса строки) и
 * строки ограды, можно с `$ `; `rest` — раздел без них: место, названное
 * только внутри команды, не названо.
 */
export function grepCommands(section: string): {
  commands: string[];
  rest: string;
} {
  const commands: string[] = [];
  const rest: string[] = [];
  let block: string[] = [];
  let fence: string | undefined;
  const flush = () => {
    if (block.length > 0) {
      rest.push(inlineCommands(block.join('\n'), commands));
    }
    block = [];
  };
  for (const line of section.split(/\r?\n/)) {
    const mark = FENCE_RE.exec(line)?.[1];
    if (fence !== undefined) {
      if (closesFence(fence, mark, line)) fence = undefined;
      const text = line.trim().replace(PROMPT_RE, '');
      if (isCommand(text)) commands.push(text);
      else rest.push(line);
      continue;
    }
    if (mark) {
      flush();
      fence = mark;
      continue;
    }
    if (line.trim() === '' || BLOCK_START_RE.test(line)) flush();
    block.push(line);
  }
  flush();
  return { commands, rest: rest.join('\n') };
}

/** Вне кавычек оболочка прочла бы это не буквально */
const SHELL_CHARS = new Set('|;&<>`$()#*?[{');
/** В двойных кавычках косая снимается только перед ними */
const ESCAPED_IN_DOUBLE = new Set('$`"\\');
/** После `$` в двойных кавычках — подстановка */
const EXPANSION_RE = /^[\w@*#?!$({-]/;

/** Слова команды, как их разобрал бы sh, без подстановок; иначе отказ */
export function grepArgv(
  command: string,
): { argv: string[] } | { error: string } {
  const argv: string[] = [];
  let word: string | undefined;
  let quote: '"' | "'" | undefined;
  for (let i = 0; i < command.length; i++) {
    const char = command[i] ?? '';
    const next = command[i + 1] ?? '';
    if (quote === "'") {
      if (char === "'") quote = undefined;
      else word += char;
    } else if (quote === '"') {
      if (char === '"') quote = undefined;
      else if (char === '\\' && ESCAPED_IN_DOUBLE.has(next)) {
        word += next;
        i++;
      } else if (char === '`' || (char === '$' && EXPANSION_RE.test(next))) {
        return { error: `«${char}» в двойных кавычках — бери одинарные` };
      } else word += char;
    } else if (char === ' ' || char === '\t') {
      if (word !== undefined) argv.push(word);
      word = undefined;
    } else if (char === '"' || char === "'") {
      quote = char;
      word ??= '';
    } else if (char === '\\') {
      if (next === '') return { error: '«\\» в конце команды' };
      word = (word ?? '') + next;
      i++;
    } else if (SHELL_CHARS.has(char)) {
      return {
        error: `«${char}» вне кавычек: команда идёт без оболочки — возьми в кавычки`,
      };
    } else word = (word ?? '') + char;
  }
  if (quote !== undefined) return { error: 'незакрытая кавычка' };
  if (word !== undefined) argv.push(word);
  return { argv };
}

const LONG_OPTIONS = new Set(['--and', '--or', '--not', '--untracked']);
/** Слитные короткие; `e` — только последней: за ней образец */
const SHORT_RE = /^-(?=.)[niwEFGPI]*e?$/;

/** Белый список флагов и один образец до `--`; `paths` — всё после `--` */
export function grepArgs(
  argv: readonly string[],
): { paths: string[] } | { error: string } {
  const patterns: string[] = [];
  const positional: string[] = [];
  let paths: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--') {
      paths = argv.slice(i + 1);
      break;
    }
    if (LONG_OPTIONS.has(arg)) continue;
    if (SHORT_RE.test(arg)) {
      if (!arg.endsWith('e')) continue;
      const value = argv[++i];
      if (value === undefined) return { error: `после ${arg} нет образца` };
      patterns.push(value);
    } else if (arg.startsWith('-')) {
      return { error: `флаг ${arg} вне белого списка` };
    } else positional.push(arg);
  }
  const extra = positional[patterns.length > 0 ? 0 : 1];
  if (extra !== undefined) {
    return { error: `лишнее «${extra}»: пути — после \`--\`` };
  }
  const all = [...patterns, ...positional];
  if (all.length === 0 || all.includes('')) return { error: 'пустой образец' };
  return { paths };
}

const GIT_ARGS = [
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
];
/** Запись `git grep -z -n`: путь, номер строки, текст */
const MATCH_RE = /([^\0]+)\0(\d+)\0[^\n]*\n/g;
/** Pathspec-магия и шаблон: существование не проверить */
const PATTERN_PATH_RE = /^:|[*?[]/;

type Match = { path: string; line: number };

/** Найденное командой; отказ — сообщение */
function search(
  command: string,
  root: string,
  git: GitRun,
): { matches: Match[] } | { error: string } {
  const words = grepArgv(COMMAND_RE.exec(command)?.[1] ?? '');
  if ('error' in words) return words;
  const checked = grepArgs(words.argv);
  if ('error' in checked) return checked;
  const absent = checked.paths.find(
    (path) => !PATTERN_PATH_RE.test(path) && !existsSync(resolve(root, path)),
  );
  if (absent !== undefined) return { error: `нет пути ${absent}` };
  const run = git([...GIT_ARGS, ...words.argv]);
  if (run.code === 1) return { matches: [] };
  if (run.code !== 0) {
    const why =
      run.err.trim() ||
      `прерван: дольше ${TIMEOUT_MS / 1000} с или вывод больше 16 МБ`;
    return { error: why };
  }
  return {
    matches: [...run.out.matchAll(MATCH_RE)].map(([, path = '', line]) => ({
      path,
      line: Number(line),
    })),
  };
}

/** Перед путём от корня — только `./` или `../` (ссылка markdown) */
const RELATIVE_RE = /(?:^|[^\p{L}\p{N}_./-])(?:\.{1,2}\/)+$/u;
const PATH_CHAR_RE = /[\p{L}\p{N}_./-]/u;
/** Номера после `путь:` — `12`, `12,15-18` */
const LINES_RE = /^\d+(?:[-–]\d+)?(?:,\d+(?:[-–]\d+)?)*/;

/** Диапазоны строк файла `path`, названные в тексте полным путём от корня */
function namedRanges(text: string, path: string): [number, number][] {
  const ranges: [number, number][] = [];
  const head = `${path}:`;
  for (
    let at = text.indexOf(head);
    at !== -1;
    at = text.indexOf(head, at + 1)
  ) {
    const before = text.slice(Math.max(0, at - 200), at);
    const part = PATH_CHAR_RE.test(before.at(-1) ?? '');
    if (part && !RELATIVE_RE.test(before)) continue;
    const list = LINES_RE.exec(text.slice(at + head.length))?.[0];
    for (const item of list?.split(',') ?? []) {
      const [from = 0, to = from] = item.split(/[-–]/).map(Number);
      ranges.push([from, to]);
    }
  }
  return ranges;
}

/** `12,15-18` по возрастающим номерам */
function compress(lines: readonly number[]): string {
  const ranges: [number, number][] = [];
  for (const line of lines) {
    const last = ranges.at(-1);
    if (last && line === last[1] + 1) last[1] = line;
    else ranges.push([line, line]);
  }
  return ranges
    .map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`))
    .join(',');
}

/**
 * Команды раздела `section` повторены в `root`; найденное вне `work/` и файла
 * сдачи `file` названо в разделе. `places` — число требуемых мест.
 */
export function grepHandover(input: {
  section: string;
  root: string;
  file: string;
  git: GitRun;
}): { commands: number; places: number; errors: string[] } {
  const { section, root, git } = input;
  const own = resolve(root, input.file);
  const { commands, rest } = grepCommands(section);
  const found = new Map<string, Set<number>>();
  const errors: string[] = [];
  for (const command of commands) {
    const result = search(command, root, git);
    if ('error' in result) {
      errors.push(`команда не повторена: ${command} — ${result.error}`);
      continue;
    }
    for (const { path, line } of result.matches) {
      if (path.startsWith('work/') || resolve(root, path) === own) continue;
      found.set(path, (found.get(path) ?? new Set()).add(line));
    }
  }
  const stray = STRAY_RE.exec(rest.replace(OUTPUT_RE, ''));
  if (stray) {
    const line = stray.input.slice(stray.index).split('\n')[0] ?? '';
    errors.push(
      `команда не распознана: ${line} — команда — inline-код (не более одного переноса строки) или строка ограды с началом «git grep »; проверь непарную обратную кавычку рядом`,
    );
  }
  let places = 0;
  for (const [path, lines] of found) {
    places += lines.size;
    const ranges = namedRanges(rest, path);
    const missing = [...lines]
      .filter((n) => !ranges.some(([from, to]) => n >= from && n <= to))
      .sort((a, b) => a - b);
    if (missing.length === 0) continue;
    errors.push(
      `найдено git grep, в сдаче не названо: ${path}:${compress(missing)}`,
    );
  }
  return { commands: commands.length, places, errors };
}
