/**
 * Мутанты изменённых строк (D-143): строки хунков `git diff -U0`, замены
 * операторов по тексту строки, связанные тесты. Без разбора TypeScript —
 * мутант, который не собирается, отсеивает `tsc` у команды (`MutateCommand`).
 */
import { basename, dirname } from 'node:path';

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
  { find: /\?\?/g, to: '||', change: '?? → ||' },
  { find: /(?<![\w)\]!=])!(?=[\w(.])/g, to: '', change: 'снято !' },
  { find: /\btrue\b/g, to: 'false', change: 'true → false' },
  { find: /\bfalse\b/g, to: 'true', change: 'false → true' },
];

const SKIP =
  /^\s*(?:$|\/\/|\/\*|\*|import\b|export (?:type|\{)|[})\]];?,?\s*$)/;
const STRING = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
/** Вызов отдельной инструкцией: `x.y(…);`, `await f(…);` */
const CALL = /^(\s*)(?:await\s+)?[\w$.]+(?:<[^>]*>)?\(.*\);\s*$/;
const KEYWORD = /^\s*(?:return|const|let|var|throw|if|for|while|new|super)\b/;
/** Строка-лексема (`'utf8'`, `'node:fs'`, `'--noEmit'`) аргументом или элементом массива: тип сужен, `''` — шум */
const LEXEME_ARG = /^[\w:./-]+$/;
/** Перед строкой — ключ поля объекта: `{ key: `, `, key: `, ключ в начале строки (не тернарный `? a : `) */
const FIELD_VALUE = /(?:^|[{,])\s*[\w$]+\??\s*:$/;
/** Строка — вся строка кода: элемент таблицы или массива подписей (`'…',`) */
const DATA_ROW = /^\s*$|^\s*[,+]?\s*$/;

/** Мутанты строки кода: каждая замена — отдельный мутант, по порядку операторов и места */
export function mutantsOf(line: string): Mutant[] {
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
  for (const { find, to, change } of SWAPS) {
    for (const m of line.matchAll(find)) {
      if (inString(m.index)) continue;
      const text =
        line.slice(0, m.index) + to + line.slice(m.index + m[0].length);
      mutants.push({ text, change });
    }
  }
  // Подписи и данные — не ветвление: `''` в них тесты ловят разве что
  // сравнением текста, а живой мутант — шум (D-143).
  for (const { start, end, body, quote } of strings) {
    if (body === '') continue;
    const before = line.slice(0, start).trimEnd();
    const after = line.slice(end).trimStart();
    const listed = /[([,]$/.test(before) && /^[)\],]/.test(after);
    if (listed && LEXEME_ARG.test(body)) continue;
    if (FIELD_VALUE.test(before)) continue;
    if (DATA_ROW.test(line.slice(0, start)) && DATA_ROW.test(line.slice(end)))
      continue;
    mutants.push({
      text: `${line.slice(0, start)}''${line.slice(end)}`,
      change: `${quote}${body}${quote} → ''`,
    });
  }
  const call = CALL.exec(line);
  if (call !== null && !KEYWORD.test(line)) {
    mutants.push({ text: `${call[1]};`, change: 'вызов убран' });
  }
  return mutants;
}

/** Тесты файла: `<имя>.test.ts` и разрезы `<имя>.<срез>.test.ts` в том же каталоге */
export function relatedTests(file: string, files: readonly string[]): string[] {
  const dir = dirname(file);
  const name = basename(file, '.ts');
  return files.filter((path) => {
    if (dirname(path) !== dir || !path.endsWith('.test.ts')) return false;
    // `<имя>.test.ts` — тоже `<имя>.`; `<имя>-…` — другой модуль.
    return basename(path).startsWith(`${name}.`);
  });
}
