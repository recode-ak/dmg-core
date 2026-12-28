/**
 * Мутанты изменённых строк (D-143): строки хунков `git diff -U0`, замены
 * операторов по тексту строки, связанные тесты. Без разбора TypeScript —
 * мутант, который не собирается, отсеивает `tsc` у команды (`MutateCommand`).
 */
import { basename, dirname } from 'node:path';
import { codeOf, reviewMutants } from './review-mutants';

/** Мутант строки: новый текст и что заменено */
export type Mutant = { readonly text: string; readonly change: string };

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

/** Номера строк нового файла, добавленных или изменённых в `git diff -U0` */
export function changedLines(diff: string): number[] {
  const lines: number[] = [];
  for (const row of diff.split('\n')) {
    const [, start, count = '1'] = HUNK.exec(row) ?? [];
    if (start === undefined) continue;
    for (let i = 0; i < Number(count); i++) lines.push(Number(start) + i);
  }
  return lines;
}

/**
 * Разбирается ли файл целиком (`Bun.Transpiler.scan`); путь на «x» — `tsx`,
 * иначе `ts`. Не ловит неверный RegExp и `return` вне функции (D-162).
 */
export function parses(file: string, text: string): boolean {
  try {
    new Bun.Transpiler({ loader: file.endsWith('x') ? 'tsx' : 'ts' }).scan(
      text,
    );
    return true;
  } catch {
    return false;
  }
}

/** Замена: что ищем, на что меняем; ищется вне строковых литералов */
type Swap = {
  readonly find: RegExp;
  readonly to: string;
  readonly change: string;
};

const SWAPS: readonly Swap[] = [
  { find: /===/g, to: '!==', change: '=== → !==' },
  { find: /!==/g, to: '===', change: '!== → ===' },
  { find: />=/g, to: '>', change: '>= → >' },
  { find: /<=/g, to: '<', change: '<= → <' },
  // Только с пробелами по краям: `<` и `>` дженериков и `=>` — не сравнения.
  { find: /(?<= )>(?= )/g, to: '>=', change: '> → >=' },
  { find: /(?<= )<(?= )/g, to: '<=', change: '< → <=' },
  { find: /&&/g, to: '||', change: '&& → ||' },
  { find: /\|\|/g, to: '&&', change: '|| → &&' },
  { find: /(?<![\w)\]!=])!(?=[\w(.])/g, to: '', change: 'снято !' },
  { find: /\btrue\b/g, to: 'false', change: 'true → false' },
  { find: /\bfalse\b/g, to: 'true', change: 'false → true' },
];

/** Целое десятичное: не часть имени, дроби, `1_000`, `0x10`, `10n`; не сразу после `[` */
const NUMBER = /(?<![\w$.[])\d+(?![\w$.])/g;
const SKIP =
  /^\s*(?:$|\/\/|\/\*|\*|import\b|export (?:type|\{)|export\s*\*|\}\s*from\s*['"]|[})\]];?,?\s*$)/;
const STRING = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
/** Вызов отдельной инструкцией: `x.y(…);`, `await f(…);` */
const CALL = /^(\s*)(?:await\s+)?[\w$][\w$.]*(?:<[^>]*>)?\(.*\);\s*$/;
const KEYWORD = /^\s*(?:return|const|let|var|throw|if|for|while|new|super)\b/;
/** Перед строкой — ключ поля объекта: `{ key: `, `, key: `, ключ в начале строки (не тернарный `? a : `) */
const FIELD_VALUE = /(?:^|[{,])\s*[\w$]+\??\s*:$/;
/** Строка — вся строка кода: элемент таблицы или массива подписей (`'…',`) */
const DATA_ROW = /^\s*$|^\s*[,+]?\s*$/;

/**
 * Вызовы, первый аргумент которых — подпись поля: её печатают документы, а
 * поведения за ней нет (D-184)
 */
const CAPTION =
  /(?<![\w$.])(?:v\.description|F\.(?:uuid|timestamp|day|string|int|boolean|expectedVersion))\(\s*/g;
/** У `F.picklist` подпись — второй аргумент: варианты мутируют */
const PICKLIST = /(?<![\w$.])F\.picklist\(/g;
/** `visible` печатает снимок только у операции, агрегата, модуля и процесса */
const VISIBLE_FILE = /\.(?:uc|ar|module|process)\.ts$/;
/** Значение поля `visible` — литерал целиком, а не начало выражения */
const VISIBLE = /(?<![\w$.])visible:\s*(?=(?:true|false)\s*(?:[,}]|\/[/*]|$))/g;
/** Слова, после которых шаблон — не аргумент тега */
const WORDS = new Set(
  'await case default delete do else extends in instanceof of return throw typeof void yield'.split(
    ' ',
  ),
);

/** Позиции подписей в строке: начала их литералов */
function captions(line: string): ReadonlySet<number> {
  const found = new Set(
    [...line.matchAll(CAPTION)].map((m) => m.index + m[0].length),
  );
  const code = codeOf(line);
  for (const m of line.matchAll(PICKLIST)) {
    let depth = 0;
    for (let i = m.index + m[0].length; i < line.length; i++) {
      if (!code[i]) continue;
      const c = line[i] ?? '';
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth--;
      else if (c === ',' && depth === 0) {
        const rest = line.slice(i + 1);
        found.add(i + 1 + rest.length - rest.trimStart().length);
        break;
      }
    }
  }
  return found;
}

/** Перед шаблоном — тег: имя, `)` или `]`, а не слово языка */
function tagged(head: string): boolean {
  const text = head.trimEnd();
  if (/[\])]$/.test(text)) return true;
  const found = /(\.?)([A-Za-z_$][\w$]*)$/.exec(text);
  return found !== null && (found[1] === '.' || !WORDS.has(found[2] ?? ''));
}

/**
 * Мутанты строки кода: каждая замена — отдельный мутант, по порядку
 * операторов и места. Не мутируют подписи полей и `visible` там, где его
 * держит снимок (`file` — чей это код, D-184).
 */
export function mutantsOf(line: string, file = ''): Mutant[] {
  if (SKIP.test(line)) return [];
  const strings = [...line.matchAll(STRING)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    body: m[0].slice(1, -1),
    quote: m[0][0],
  }));
  const inString = (at: number) =>
    strings.some(({ start, end }) => at > start && at < end);
  const mutants: Mutant[] = [];
  const shown = new Set(
    VISIBLE_FILE.test(file)
      ? [...line.matchAll(VISIBLE)].map((m) => m.index + m[0].length)
      : [],
  );
  for (const { find, to, change } of SWAPS) {
    for (const m of line.matchAll(find)) {
      if (inString(m.index) || shown.has(m.index)) continue;
      const text =
        line.slice(0, m.index) + to + line.slice(m.index + m[0].length);
      mutants.push({ text, change });
    }
  }
  // Порог: целое десятичное `≥ 2` вне строки, индекса `[n]`, имени и дроби;
  // `0` и `1` — пустота и единица, их мутанты — шум (D-151).
  // Хвостовой комментарий — не код: число в нём мутант не трогает.
  const comment = [...line.matchAll(/\/\//g)].find(
    (m) => !inString(m.index),
  )?.index;
  for (const m of line.matchAll(NUMBER)) {
    const n = Number(m[0]);
    if (n < 2 || inString(m.index)) continue;
    if (comment !== undefined && m.index > comment) continue;
    for (const to of [n + 1, n - 1]) {
      const text =
        line.slice(0, m.index) + to + line.slice(m.index + m[0].length);
      mutants.push({ text, change: `${n} → ${to}` });
    }
  }
  // Подписи и данные — не ветвление: `''` в них тесты ловят разве что
  // сравнением текста, а живой мутант — шум (D-143).
  const caption = captions(line);
  for (const { start, end, body, quote } of strings) {
    if (body === '' || caption.has(start)) continue;
    // Аргумент и элемент массива мутируют: `endsWith('')` — логика, а где тип
    // сужен (`'utf8'`), `''` отсеет `tsc`.
    if (FIELD_VALUE.test(line.slice(0, start).trimEnd())) continue;
    if (DATA_ROW.test(line.slice(0, start)) && DATA_ROW.test(line.slice(end)))
      continue;
    // Тег берёт только шаблон: `String.raw''` не разбирается.
    const empty = quote === '`' && tagged(line.slice(0, start)) ? '``' : "''";
    mutants.push({
      text: `${line.slice(0, start)}${empty}${line.slice(end)}`,
      change: `${quote}${body}${quote} → ${empty}`,
    });
  }
  const call = CALL.exec(line);
  if (call !== null && !KEYWORD.test(line)) {
    mutants.push({ text: `${call[1]};`, change: 'вызов убран' });
  }
  mutants.push(...reviewMutants(line));
  // Один текст — один мутант: разные замены дают его иногда одинаково.
  const seen = new Set<string>();
  return mutants.filter(({ text }) => !seen.has(text) && seen.add(text));
}

const EXT = /\.[cm]?tsx?$/;

/**
 * Тесты файла: `<имя>.test.ts` и разрезы `<имя>.<срез>.test.ts` в том же
 * каталоге (и `.tsx`, `.mts`, `.cts`); `<имя>.test.*` — первым: обычно он
 * быстрый, а убитому мутанту хватает первого упавшего (`bun test --bail`).
 */
export function relatedTests(file: string, files: readonly string[]): string[] {
  const dir = dirname(file);
  const name = basename(file).replace(EXT, '');
  const own = (path: string) => /^[^.]+\.test\./.test(basename(path));
  const found = files.filter((path) => {
    if (dirname(path) !== dir || !/\.test\.[cm]?tsx?$/.test(path)) return false;
    // `<имя>.test.ts` — тоже `<имя>.`; `<имя>-…` — другой модуль.
    return basename(path).startsWith(`${name}.`);
  });
  return [...found.filter(own), ...found.filter((path) => !own(path))];
}
