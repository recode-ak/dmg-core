/**
 * Мутанты, которые ревьюеры ставили руками (D-160): снятая обёртка вызова,
 * `.finally` → `.then`, снятый операнд цепочки `&&`/`||`, снятая охранная
 * строка; из замера DISC-94 — `findLast`, поле-разворот, ветка тернарного с
 * шаблоном (D-163). По тексту строки, без разбора TypeScript: несобирающийся
 * мутант отсеивает `tsc` у команды; строки и хвостовой `//` не трогаются.
 * @see src/cli/mutate/mutants.test.ts
 */
import type { Mutant } from './mutants';

/** Имена перед `(`, которые не вызов: ключевые слова */
const KEYWORDS = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'function',
  'return',
  'typeof',
  'await',
  'super',
  'import',
]);
/** Вызов: `new X(`, `f(`, `A.b.c(`, с дженериком `f<T>(` */
const CALL =
  /(new\s+)?([A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*)\s*(?:<[^<>()]*>)?\(/g;
/** После `)` — тело объявления: `{`, `: T {`, `=>` */
const DECLARATION = /^(?::[^=]*)?\{|^=>/;
/** Строка-операнд многострочной цепочки: `  cond &&` */
const OPERAND_LINE = /^\s*\S.*\s(?:&&|\|\|)\s*$/;
const STATEMENT =
  /^\s*(?:\}\s*)?(?:else\s+)?(?:if|return|while|for|const|let|var|case)\b/;
/** Начало строки-сигнатуры: модификаторы перед именем */
const SIGNATURE_HEAD =
  /^\s*(?:(?:export|declare|function|abstract|public|private|protected|static|readonly|async|get|set)\s+)*$/;
/** Хвост выражения: после `return`, `=` (не сравнения), `=>` */
const TAIL = /\breturn\s+|[^=!<>]=\s+|=>\s+/;
/** Охранная строка: `if (…) return|throw|continue|break …;` в одну строку */
const GUARD = /^\s*if\s*\(.*\)\s*(?:return|throw|continue|break)\b[^{]*;\s*$/;

type Span = { readonly from: number; readonly to: number };

/**
 * Строка — поле-разворот по пути с точкой: `...spec.ids,`. Запятая
 * обязательна: без неё это начало цепочки, и снятие не разбирается.
 */
const FIELD_SPREAD =
  /^\s*\.\.\.[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)+\s*,\s*(?:\/\/.*)?$/;

/** Мутанты операторов ревью для строки кода */
export function reviewMutants(line: string): Mutant[] {
  const code = codeOf(line);
  return [
    ...unwrapped(line, code),
    ...finallies(line, code),
    ...operands(line, code),
    ...findLasts(line, code),
    ...branches(line, code),
    ...(FIELD_SPREAD.test(line)
      ? [{ text: '', change: 'поле-разворот снято' }]
      : []),
    ...(GUARD.test(line)
      ? [{ text: '', change: 'охранная строка снята' }]
      : []),
  ];
}

/**
 * Маска кода: `false` — символ внутри строкового литерала или хвостового
 * комментария `//`.
 */
export function codeOf(line: string): boolean[] {
  const code = new Array<boolean>(line.length).fill(true);
  let quote: string | undefined;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote !== undefined) {
      code[i] = false;
      if (c === '\\') code[++i] = false;
      else if (c === quote) quote = undefined;
    } else if (c === '/' && line[i + 1] === '/') {
      code.fill(false, i);
      break;
    } else if (c === "'" || c === '"' || c === '`') {
      quote = c;
      code[i] = false;
    }
  }
  return code;
}

/** Обёртка с одним аргументом: функция, `new X(…)`, статический `Тип.метод(…)` → аргумент */
function unwrapped(line: string, code: boolean[]): Mutant[] {
  const out: Mutant[] = [];
  for (const m of line.matchAll(CALL)) {
    const [, isNew, callee = ''] = m;
    if (!code[m.index]) continue;
    const names = callee.split(/\??\./);
    if (names.some((name) => KEYWORDS.has(name))) continue;
    // `xs.map(f)`, `SEGMENT.test(x)` — вызов у значения: получатель не в
    // обёртке; `Тип.метод(x)` — снимается
    if (names.length > 1 && !/^[A-Z][\w$]*[a-z]/.test(names[0] ?? '')) continue;
    const head = line.slice(0, m.index);
    // после `.`, `)`, `]` — звено цепочки; разворот `...` — не цепочка
    if (/(?:(?<!\.)\.|[\])])\s*$/.test(head) && !/\.\.\.\s*$/.test(head))
      continue;
    const open = m.index + m[0].length - 1;
    const call = argsOf(line, code, open);
    if (call === undefined || call.args.length !== 1) continue;
    const after = line.slice(call.close + 1).trimStart();
    if (DECLARATION.test(after)) continue;
    // сигнатура без тела: `f(x): T;` — интерфейс, перегрузка, абстрактный
    if (SIGNATURE_HEAD.test(head) && after.startsWith(':')) continue;
    // `new XError(…)` → бросок строки — шум; вызов-инструкция `f(x);`,
    // `await f(x);` → `x;` — то же, что «вызов убран»
    if (isNew && /Error$/.test(callee)) continue;
    const instruction =
      /^\s*(?:await\s+)?$/.test(head) && /^;?\s*$/.test(after);
    if (instruction) continue;
    const [arg] = call.args;
    const inner = arg === undefined ? '' : line.slice(arg.from, arg.to).trim();
    if (inner.startsWith('...')) continue;
    out.push({
      text: line.slice(0, m.index) + inner + line.slice(call.close + 1),
      change: `обёртка ${isNew ? 'new ' : ''}${callee}(…) снята`,
    });
  }
  return out;
}

/** Аргументы вызова со скобкой `open`: границы и закрывающая; нет пары в строке — `undefined` */
function argsOf(
  line: string,
  code: boolean[],
  open: number,
): { args: Span[]; close: number } | undefined {
  const args: Span[] = [];
  let depth = 0;
  let from = open + 1;
  for (let i = open; i < line.length; i++) {
    if (!code[i]) continue;
    const c = line[i] ?? '';
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      depth--;
      if (depth === 0) {
        if (line.slice(from, i).trim() !== '') args.push({ from, to: i });
        return { args, close: i };
      }
    } else if (c === ',' && depth === 1) {
      args.push({ from, to: i });
      from = i + 1;
    }
  }
  return undefined;
}

function finallies(line: string, code: boolean[]): Mutant[] {
  return [...line.matchAll(/\.finally\(/g)]
    .filter((m) => code[m.index])
    .map((m) => ({
      text: `${line.slice(0, m.index)}.then(${line.slice(m.index + 9)}`,
      change: '.finally → .then',
    }));
}

function findLasts(line: string, code: boolean[]): Mutant[] {
  return [...line.matchAll(/\.findLast(Index)?\(/g)]
    .filter((m) => code[m.index])
    .map((m) => {
      const index = m[1] ?? '';
      return {
        text: `${line.slice(0, m.index)}.find${index}(${line.slice(m.index + m[0].length)}`,
        change: `.findLast${index} → .find${index}`,
      };
    });
}

/** Уровень разбора строки: код (скобка, `${`) или текст шаблонного литерала */
type Level =
  | { readonly template: false; pending: number }
  | {
      readonly template: true;
      readonly from: number;
      readonly branch: boolean;
    };

/**
 * Ветка тернарного — непустой шаблонный литерал → `''`, и вложенный в `${}`.
 * `:` — тернарный, когда на его уровне скобок ждёт `?` или строка с него
 * начата: поле объекта, `case` и тип так не выглядят. Строка с `extends`
 * перед `?` — условный тип, не мутирует; блочный комментарий пропускается, RegExp не виден
 * (DISC-102).
 */
function branches(line: string, code: boolean[]): Mutant[] {
  const conditional = line.matchAll(/\bextends\b(?=[^?]*\?)/g);
  if ([...conditional].some((m) => code[m.index])) return [];
  const out: Mutant[] = [];
  const stack: Level[] = [{ template: false, pending: 0 }];
  // последний значащий символ — `?` или `:` тернарного
  let ternary = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i] ?? '';
    const next = line[i + 1];
    const level = stack.at(-1) as Level;
    if (level.template) {
      if (c === '\\') i++;
      else if (c === '$' && next === '{') {
        stack.push({ template: false, pending: 0 });
        i++;
      } else if (c === '`') {
        stack.pop();
        if (level.branch && i > level.from + 1) {
          out.push({
            text: `${line.slice(0, level.from)}''${line.slice(i + 1)}`,
            change: "ветка тернарного → ''",
          });
        }
      }
      continue;
    }
    if (/\s/.test(c)) continue;
    if (c === '/' && next === '/') break;
    if (c === '/' && next === '*') {
      const end = line.indexOf('*/', i + 2);
      i = end < 0 ? line.length : end + 1;
      continue;
    }
    const branch = ternary;
    ternary = false;
    if (c === "'" || c === '"') {
      for (i++; i < line.length && line[i] !== c; i++) {
        if (line[i] === '\\') i++;
      }
    } else if (c === '`') {
      stack.push({ template: true, from: i, branch });
    } else if ('([{'.includes(c)) {
      stack.push({ template: false, pending: 0 });
    } else if (')]}'.includes(c)) {
      // скобка, открытая строкой выше, уровня не снимает
      if (stack.length > 1) stack.pop();
    } else if (c === '?') {
      // `??`, `?.` и необязательное `x?:` — не тернарный
      const optional = /^\?\s*:/.exec(line.slice(i));
      if (next === '?' || next === '.') i++;
      else if (optional !== null) i += optional[0].length - 1;
      else {
        level.pending++;
        ternary = true;
      }
    } else if (c === ':') {
      if (level.pending > 0) {
        level.pending--;
        ternary = true;
      } else ternary = line.slice(0, i).trim() === '';
    }
  }
  return out;
}

/**
 * Операнды цепочки одного вида — по одному: в скобках, в хвосте после
 * `return`, `=`, `=>`, а без хвоста — во всей строке-продолжении; строка-
 * операнд многострочной цепочки — целиком.
 */
function operands(line: string, code: boolean[]): Mutant[] {
  const out: Mutant[] = [];
  if (OPERAND_LINE.test(line) && !STATEMENT.test(line) && whole(line, code)) {
    out.push({ text: '', change: 'строка-операнд снята' });
  }
  const groups: Span[] = [];
  const open: number[] = [];
  for (let i = 0; i < line.length; i++) {
    if (!code[i]) continue;
    if (line[i] === '(') open.push(i);
    else if (line[i] === ')') {
      const from = open.pop();
      if (from !== undefined) groups.push({ from: from + 1, to: i });
    }
  }
  const tail = TAIL.exec(line);
  if (tail !== null && code[tail.index]) {
    const semi = line.lastIndexOf(';');
    groups.push({
      from: tail.index + tail[0].length,
      to: semi > tail.index ? semi : line.length,
    });
  } else if (!STATEMENT.test(line)) {
    const whole = /^(\s*)(.*?)\s*[?,;{]?\s*$/.exec(line);
    const indent = whole?.[1]?.length ?? 0;
    groups.push({ from: indent, to: indent + (whole?.[2]?.length ?? 0) });
  }
  for (const group of groups) out.push(...dropped(line, code, group));
  return out;
}

/**
 * Строка — целый операнд: скобки парные, не ветвь тернарного (`: x &&`,
 * `? x &&`). `(a ||` и `b) ||` — не снимаются.
 */
function whole(line: string, code: boolean[]): boolean {
  if (/^\s*[?:]/.test(line)) return false;
  let depth = 0;
  for (let i = 0; i < line.length; i++) {
    if (!code[i]) continue;
    const c = line[i] ?? '';
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && --depth < 0) return false;
  }
  return depth === 0;
}

/**
 * Мутанты группы: каждый операнд цепочки снят вместе с соседним оператором.
 * Граница группы — `,`, `=>`, `?` и `:` тернарного на её уровне: части —
 * отдельные группы.
 */
function dropped(line: string, code: boolean[], group: Span): Mutant[] {
  const ops: { at: number; op: string }[] = [];
  const cuts: Span[] = [];
  let depth = 0;
  // скобка, закрывшая уровень группы (хвост `=> a && b)` внутри вызова), — её конец
  let end = group.to;
  for (let i = group.from; i < end; i++) {
    if (!code[i]) continue;
    const c = line[i] ?? '';
    const two = line.slice(i, i + 2);
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      if (--depth < 0) end = i;
    } else if (depth !== 0) continue;
    else if (two === '&&' || two === '||') {
      ops.push({ at: i, op: two });
      i++;
    } else if (two === '=>') {
      cuts.push({ from: i, to: i + 2 });
      i++;
      // `?.` — не тернарный; `??` с `&&`/`||` без скобок не смешивается
    } else if (two === '?.') i++;
    else if (c === ',' || c === '?' || c === ':') {
      cuts.push({ from: i, to: i + 1 });
    }
  }
  if (cuts.length > 0) {
    const edges = [{ from: group.from, to: group.from }, ...cuts];
    return edges.flatMap((cut, i) =>
      dropped(line, code, { from: cut.to, to: cuts[i]?.from ?? end }),
    );
  }
  const [first] = ops;
  if (first === undefined || ops.some(({ op }) => op !== first.op)) return [];
  const bounds = [group.from, ...ops.map(({ at }) => at), end];
  const spans = bounds.slice(0, -1).map((at, i) => {
    const from = i === 0 ? at : at + 2;
    const text = line.slice(from, bounds[i + 1]);
    const start = from + (text.length - text.trimStart().length);
    return { from: start, to: start + text.trim().length };
  });
  if (spans.some(({ from, to }) => from === to)) return [];
  return spans.map((span, i) => {
    const next = spans[i + 1];
    const prev = spans[i - 1];
    const text =
      i === 0 && next !== undefined
        ? line.slice(0, span.from) + line.slice(next.from)
        : line.slice(0, prev?.to ?? span.from) + line.slice(span.to);
    return { text, change: `операнд ${first.op} снят` };
  });
}
