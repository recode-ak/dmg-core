import { describe, expect, test } from 'bun:test';
import { changedLines, mutantsOf, parses, relatedTests } from './mutants';
import { reviewMutants } from './review-mutants';

describe('changedLines', () => {
  test('строки добавленных хунков `git diff -U0` по номерам нового файла', () => {
    const diff = [
      'diff --git a/x.ts b/x.ts',
      '@@ -3 +3 @@',
      '-a',
      '+b',
      '@@ -10,0 +11,3 @@ class X {',
      '+c',
      '+d',
      '+e',
      '@@ -20,2 +23,0 @@',
      '-f',
      '-g',
    ].join('\n');
    expect(changedLines(diff)).toEqual([3, 11, 12, 13]);
  });

  test('нет хунков — пусто', () => {
    expect(changedLines('')).toEqual([]);
  });
});

describe('parses', () => {
  test('синтаксис файла целиком: ошибка и `break` вне цикла — нет; shebang и ошибка типов — да', () => {
    expect(parses('a.ts', 'const a = ;')).toBe(false);
    expect(parses('a.ts', 'function f() {\n  break;\n}\n')).toBe(false);
    expect(parses('a.ts', '#!/usr/bin/env bun\nexport const a = 1;\n')).toBe(
      true,
    );
    expect(parses('a.ts', "export const a: number = 'x';\n")).toBe(true);
  });

  test('загрузчик по расширению: `.tsx` — JSX, `.ts` — стрелка с дженериком', () => {
    const generic = 'export const f = <T>(x: T) => x;\n';
    expect(parses('a.ts', generic)).toBe(true);
    expect(parses('a.tsx', generic)).toBe(false);
    expect(parses('a.tsx', 'export const v = <div>x</div>;\n')).toBe(true);
    expect(parses('a.ts', 'export const v = <div>x</div>;\n')).toBe(false);
  });
});

describe('mutantsOf', () => {
  const texts = (line: string) => mutantsOf(line).map(({ text }) => text);

  test('сравнения и логика: каждая замена — отдельный мутант', () => {
    expect(texts('  if (a === b && c >= d) return;')).toEqual([
      '  if (a !== b && c >= d) return;',
      '  if (a === b && c > d) return;',
      '  if (a === b || c >= d) return;',
      // операторы ревью (D-160): операнды цепочки, охранная строка
      '  if (c >= d) return;',
      '  if (a === b) return;',
      '',
    ]);
  });

  test('отрицание снимается, true и false меняются местами', () => {
    expect(texts('  if (!ok) x = true;')).toEqual([
      '  if (ok) x = true;',
      '  if (!ok) x = false;',
    ]);
  });

  test('?? не мутирует (на непустом значении `||` эквивалентен); строка → пустая; вызов-инструкция убирается', () => {
    expect(texts("  log(name ?? 'нет имени');")).toEqual([
      "  log(name ?? '');",
      '  ;',
    ]);
  });

  test('строка цепочки `.filter(…);` — не вызов-инструкция', () => {
    expect(texts('      .filter(Boolean);')).toEqual([]);
  });

  test('строка в начале выражения с продолжением — мутирует', () => {
    expect(texts("  'нет файла: ' + path,")).toEqual(["  '' + path,"]);
  });

  test('`=>` и `<`, `>` не трогаются: стрелки и дженерики — не сравнения', () => {
    expect(texts('  const f = (x: Map<string, number>) => x;')).toEqual([]);
  });

  test('шаблонная строка → пустая', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: строка — текст исходника с шаблоном
    expect(texts('  throw new Error(`нет ${x}`);')).toEqual([
      "  throw new Error('');",
    ]);
  });

  test('оператор сразу за кавычкой — вне строки; лексема в выражении — мутирует', () => {
    expect(texts("  if ('a'===b) f('utf8' + x);")).toEqual([
      "  if ('a'!==b) f('utf8' + x);",
      "  if (''===b) f('utf8' + x);",
      "  if ('a'===b) f('' + x);",
    ]);
  });

  test('подпись и данные не мутируют: значение поля объекта, строка-элемент таблицы', () => {
    expect(texts("  { find: /x/g, to: '!==', change: '=== → !==' },")).toEqual(
      [],
    );
    expect(texts("  '  dmg-core mutate [--base <ref>]',")).toEqual([]);
    expect(texts('  `| Дата | Коммит |`,')).toEqual([]);
  });

  test('ветвление и сообщения мутируют: сравнение, тернарный, аргумент-фраза', () => {
    expect(texts("  return kind === 'a' ? x : 'нет';")).toEqual([
      "  return kind !== 'a' ? x : 'нет';",
      "  return kind === '' ? x : 'нет';",
      "  return kind === 'a' ? x : '';",
    ]);
    expect(texts("  fail('gen — объект');")).toEqual(["  fail('');", '  ;']);
  });

  test("лексема аргументом и элементом массива мутирует: `endsWith('')` — логика, суженный тип отсеет `tsc`", () => {
    expect(texts("  if (path.endsWith('.test.ts')) x();")).toEqual([
      "  if (path.endsWith('')) x();",
    ]);
    expect(texts("  run(['git', 'HEAD']);")).toEqual([
      "  run(['', 'HEAD']);",
      "  run(['git', '']);",
      '  ;',
    ]);
  });

  test('комментарии, импорты и пустые строки — без мутантов', () => {
    expect(texts('  // if (a === b)')).toEqual([]);
    expect(texts('   * x === y')).toEqual([]);
    expect(texts("import { a } from './a';")).toEqual([]);
    expect(texts('')).toEqual([]);
  });

  test('целое число ≥ 2 — мутанты n+1 и n−1 (пороги)', () => {
    expect(mutantsOf('  if (n > 30) return;').slice(1)).toEqual([
      { text: '  if (n > 31) return;', change: '30 → 31' },
      { text: '  if (n > 29) return;', change: '30 → 29' },
      { text: '', change: 'охранная строка снята' },
    ]);
    expect(texts('const MAX = 2 ** 31 - 1;')).toEqual([
      'const MAX = 3 ** 31 - 1;',
      'const MAX = 1 ** 31 - 1;',
      'const MAX = 2 ** 32 - 1;',
      'const MAX = 2 ** 30 - 1;',
    ]);
  });

  test('не порог: 0 и 1, индекс, строка, имя, дробь, `_`, не десятичное', () => {
    const numbers = (line: string) =>
      mutantsOf(line).filter(({ change }) => /^\d+ → \d+$/.test(change));
    expect(numbers('x = 0 + 1;')).toEqual([]);
    expect(numbers('x = a[2];')).toEqual([]);
    expect(numbers("x = f('a3', `n 42`);")).toEqual([]);
    expect(numbers('x = v2 + t3d;')).toEqual([]);
    expect(numbers('x = 1.5 + 2.25;')).toEqual([]);
    expect(numbers('x = 1_000 + 0x10 + 1e3 + 10n;')).toEqual([]);
    expect(numbers('x = 1; // через 30 дней')).toEqual([]);
  });

  test('у мутанта — что заменено', () => {
    expect(mutantsOf('if (a === b) {')[0]).toEqual({
      text: 'if (a !== b) {',
      change: '=== → !==',
    });
  });
});

describe('mutantsOf — операторы ревью (D-160)', () => {
  /** Тексты мутантов строки, чья замена начинается с `kind` */
  const by = (line: string, kind: string) =>
    mutantsOf(line)
      .filter(({ change }) => change.startsWith(kind))
      .map(({ text }) => text);

  test('обёртка вызова с одним аргументом снята: функция, метод, `new`', () => {
    expect(by('    const root = realpathSync(x);', 'обёртка')).toEqual([
      '    const root = x;',
    ]);
    expect(by('    const a = new Set(list);', 'обёртка')).toEqual([
      '    const a = list;',
    ]);
    expect(by('    const a = Path.of.it(x);', 'обёртка')).toEqual([
      '    const a = x;',
    ]);
    expect(mutantsOf('    const root = realpathSync(x);')).toContainEqual({
      text: '    const root = x;',
      change: 'обёртка realpathSync(…) снята',
    });
  });

  test('не обёртка: цепочка, объявление, стрелка, разворот, без аргументов и с двумя', () => {
    expect(by('    const a = xs.map(f);', 'обёртка')).toEqual([]);
    expect(by('    return [...xs].filter(ok);', 'обёртка')).toEqual([]);
    expect(by('  test(dir: string): boolean {', 'обёртка')).toEqual([]);
    expect(by('  run(dir) {', 'обёртка')).toEqual([]);
    expect(by('export function f(x: number) {', 'обёртка')).toEqual([]);
    expect(by('    const g = (x) => 1;', 'обёртка')).toEqual([]);
    expect(by('    const a = f(...xs);', 'обёртка')).toEqual([]);
    expect(by('    const a = f();', 'обёртка')).toEqual([]);
    expect(by('    const a = f(a, b);', 'обёртка')).toEqual([]);
    expect(by('    log(x);', 'обёртка')).toEqual([]);
    expect(by("    throw new TypeError('нет');", 'обёртка')).toEqual([]);
    expect(by('    if (ok(x)) return;', 'обёртка')).toEqual([
      '    if (x) return;',
    ]);
    expect(by('    while (x) {', 'обёртка')).toEqual([]);
    expect(by("    const a = 'f(x)'; // g(y)", 'обёртка')).toEqual([]);
  });

  test('вложенные вызовы — по мутанту на обёртку', () => {
    expect(by('    const a = f(g(x));', 'обёртка')).toEqual([
      '    const a = g(x);',
      '    const a = f(x);',
    ]);
  });

  test('`.finally(` → `.then(`; в строке — нет', () => {
    expect(by('    }).finally(() => {', '.finally')).toEqual([
      '    }).then(() => {',
    ]);
    expect(by("    const a = '.finally(';", '.finally')).toEqual([]);
  });

  test('операнд цепочки одного вида — по одному; смешанные — нет', () => {
    expect(by('    return a && b && c;', 'операнд')).toEqual([
      '    return b && c;',
      '    return a && c;',
      '    return a && b;',
    ]);
    expect(by('    if (a || b) {', 'операнд')).toEqual([
      '    if (b) {',
      '    if (a) {',
    ]);
    expect(by('    if (a && b || c) {', 'операнд')).toEqual([]);
    expect(by("    const a = 'x && y';", 'операнд')).toEqual([]);
  });

  test('строка-продолжение выражения: операнды всей строки', () => {
    expect(
      by(
        '        fields !== undefined && Object.hasOwn(fields, step)',
        'операнд',
      ),
    ).toEqual([
      '        Object.hasOwn(fields, step)',
      '        fields !== undefined',
    ]);
  });

  test('строка-операнд многострочной цепочки снята целиком; ключевое слово — нет', () => {
    expect(by('          v.is(x, y) &&', 'строка-операнд')).toEqual(['']);
    expect(by('    return x &&', 'строка-операнд')).toEqual([]);
    expect(by('    if (x ||', 'строка-операнд')).toEqual([]);
    expect(by('      (from.layer === undefined ||', 'строка-операнд')).toEqual(
      [],
    );
    expect(by('      false) ||', 'строка-операнд')).toEqual([]);
    expect(by('      : head &&', 'строка-операнд')).toEqual([]);
    expect(by('      f(a, [b]) ||', 'строка-операнд')).toEqual(['']);
    expect(by("      f(')') ||", 'строка-операнд')).toEqual(['']);
  });

  test('повтор текста на строке — один мутант', () => {
    const texts = mutantsOf('          v.is(x, y) &&').map(({ text }) => text);
    expect(texts.filter((t) => t === '')).toHaveLength(1);
  });

  test('строки и комментарии — не код: кавычки трёх видов, экранирование, деление', () => {
    expect(by('    const a = "f(x)";', 'обёртка')).toEqual([]);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: текст исходника
    expect(by('    const a = `f(${x})`;', 'обёртка')).toEqual([]);
    expect(by("    const a = '\\'' + f(x);", 'обёртка')).toEqual([
      "    const a = '\\'' + x;",
    ]);
    expect(by("    const a = f('\\)', y);", 'обёртка')).toEqual([]);
    expect(by("    const a = 'f(' + g(x);", 'обёртка')).toEqual([
      "    const a = 'f(' + x;",
    ]);
    expect(by("    const a = f('a, b');", 'обёртка')).toEqual([
      "    const a = 'a, b';",
    ]);
    expect(by('    const a = x / f(y);', 'обёртка')).toEqual([
      '    const a = x / y;',
    ]);
    expect(by('    const a = ok ? f(x) : none;', 'обёртка')).toEqual([
      '    const a = ok ? x : none;',
    ]);
    expect(by('    if (isError(x)) return;', 'обёртка')).toEqual([
      '    if (x) return;',
    ]);
    expect(by('    const a = f(g(a, b));', 'обёртка')).toEqual([
      '    const a = g(a, b);',
    ]);
  });

  test('операнды: вложенные скобки, без пробелов, скобка в строке, ведущий оператор, имя замены', () => {
    expect(by('    return f(a && b) && c;', 'операнд')).toEqual([
      '    return f(b) && c;',
      '    return f(a) && c;',
      '    return c;',
      '    return f(a && b);',
    ]);
    expect(by('    return a&&b;', 'операнд')).toEqual([
      '    return b;',
      '    return a;',
    ]);
    expect(by("    if (a && f(')')) {", 'операнд')).toEqual([
      "    if (f(')')) {",
      '    if (a) {',
    ]);
    expect(by("  ok('a = ') && go;", 'операнд')).toEqual([
      '  go;',
      "  ok('a = ');",
    ]);
    expect(by('    && ready(x)', 'операнд')).toEqual([]);
    expect(mutantsOf('    return a || b;')).toContainEqual({
      text: '    return b;',
      change: 'операнд || снят',
    });
  });

  test('обёртка: разворот перед вызовом — не цепочка; получатель КАПСОМ, сигнатура, `await f(x);` — нет', () => {
    expect(by('    [...new Set(list)].map((t) => t);', 'обёртка')).toEqual([
      '    [...list].map((t) => t);',
    ]);
    expect(by('    const a = SEGMENT.test(x);', 'обёртка')).toEqual([]);
    expect(by('  of(x: string): Path;', 'обёртка')).toEqual([]);
    expect(by('  abstract run(dir: string): void;', 'обёртка')).toEqual([]);
    expect(by('export function f(x: number): string;', 'обёртка')).toEqual([]);
    expect(by('    await f(x);', 'обёртка')).toEqual([]);
    expect(by('    f(x) || g;', 'обёртка')).toEqual(['    x || g;']);
    expect(by('    const a = ok ? f(x) : none;', 'обёртка')).toEqual([
      '    const a = ok ? x : none;',
    ]);
  });

  test('операнд: граница группы — `=>`, `?`/`:` тернарного, `,` аргументов; `} else if` — условие', () => {
    expect(
      by('      .filter((f) => CODE.test(f) && !fresh.has(f))', 'операнд'),
    ).toEqual([
      '      .filter((f) => !fresh.has(f))',
      '      .filter((f) => CODE.test(f))',
    ]);
    expect(by("    const mark = marked && ok ? '*' : '';", 'операнд')).toEqual([
      "    const mark = ok ? '*' : '';",
      "    const mark = marked ? '*' : '';",
    ]);
    expect(by('    check(title, x, a && b);', 'операнд')).toEqual([
      '    check(title, x, b);',
      '    check(title, x, a);',
    ]);
    expect(by('    const a = x?.y ?? z;', 'операнд')).toEqual([]);
    expect(by('    } else if (a && b) {', 'операнд')).toEqual([
      '    } else if (b) {',
      '    } else if (a) {',
    ]);
    expect(by("  ok('= x') && go;", 'операнд')).toEqual([
      '  go;',
      "  ok('= x');",
    ]);
    expect(by('    const m = ok ? a : b && c;', 'операнд')).toEqual([
      '    const m = ok ? a : c;',
      '    const m = ok ? a : b;',
    ]);
    expect(by('    return x?.y && z;', 'операнд')).toEqual([
      '    return z;',
      '    return x?.y;',
    ]);
    expect(by('      .filter((f) =>a && b)', 'операнд')).toEqual([
      '      .filter((f) =>b)',
      '      .filter((f) =>a)',
    ]);
  });

  test('одинаковый текст от разных замен — один мутант', () => {
    const texts = mutantsOf('  const a = f(x) || f(x);').map(
      ({ text }) => text,
    );
    expect(texts.filter((t) => t === '  const a = f(x);')).toHaveLength(1);
  });

  test('охранная строка в одну строку снята; блок и многострочная — нет', () => {
    for (const line of [
      '    if (this.stopping !== undefined) return this.stopping;',
      "    if (!ok) throw new Error('нет');",
      '      if (x === undefined) continue;',
      '      if (done) break;',
      '    if (this.stopping) return;',
    ]) {
      expect(by(line, 'охранная')).toEqual(['']);
    }
    expect(by('    if (x) {', 'охранная')).toEqual([]);
    expect(by('    if (x) return {', 'охранная')).toEqual([]);
    expect(by('    if (x) { return; }', 'охранная')).toEqual([]);
  });
});

// biome-ignore-start lint/suspicious/noTemplateCurlyInString: тексты исходников
// Дословные строки корпуса DISC-94 (ручные мутанты ревью dmg-ui, Т43)
describe('операторы DISC-94', () => {
  const by = (line: string, kind: string) =>
    reviewMutants(line).filter(({ change }) => change.startsWith(kind));

  test('корпус: `findLast` → `find`', () => {
    expect(mutantsOf('    const line = this.lines().findLast(')).toContainEqual(
      {
        text: '    const line = this.lines().find(',
        change: '.findLast → .find',
      },
    );
  });

  test('`findLastIndex` → `findIndex`, каждый вызов отдельно; в строке и комментарии — нет', () => {
    expect(by('  a?.findLastIndex(f) + b.findLast(g);', '.findLast')).toEqual([
      {
        text: '  a?.findIndex(f) + b.findLast(g);',
        change: '.findLastIndex → .findIndex',
      },
      {
        text: '  a?.findLastIndex(f) + b.find(g);',
        change: '.findLast → .find',
      },
    ]);
    expect(by("  const a = '.findLast(';", '.findLast')).toEqual([]);
    expect(by('  run(); // xs.findLast(f)', '.findLast')).toEqual([]);
  });

  test('корпус: строка поле-разворота с запятой снята; хвостовой комментарий не мешает', () => {
    expect(mutantsOf('      ...spec.ids,')).toContainEqual({
      text: '',
      change: 'поле-разворот снято',
    });
    for (const line of [
      '  ...this.base.items,',
      '  ...spec?.ids,',
      '  ...spec.ids, // свои',
    ]) {
      expect(by(line, 'поле-разворот')).toHaveLength(1);
    }
  });

  test('не поле-разворот: имя без точки, `new`, вызов, разворот внутри строки, параметр, без запятой', () => {
    for (const line of [
      '      ...extra,',
      '      ...new Set(x),',
      '      ...f(x),',
      '      ...a.f(x),',
      '      { ...a.b, c },',
      '      x, ...a.b,',
      '      ...a.b, c,',
      '      ...args: string[]',
      '      // ...a.b,',
      // без запятой — начало цепочки: `.projectFiles(…)` строкой ниже
      '    ...this.scan',
      '  ...this.base.items',
      '  ...a.b // свои',
    ]) {
      expect(by(line, 'поле-разворот')).toEqual([]);
    }
  });

  test('корпус: вложенная ветка тернарного — шаблон → пустая строка', () => {
    const line =
      "        const where = `${this.who(chat_id)}${message_thread_id === undefined ? '' : `, тема ${message_thread_id}`}`;";
    expect(mutantsOf(line)).toContainEqual({
      text: "        const where = `${this.who(chat_id)}${message_thread_id === undefined ? '' : ''}`;",
      change: "ветка тернарного → ''",
    });
  });

  test('ветки тернарного: обе, на своих строках, после объекта в ветке', () => {
    const texts = (line: string) => by(line, 'ветка').map(({ text }) => text);
    expect(texts('  const a = ok ? `x ${n}` : `y`;')).toEqual([
      "  const a = ok ? '' : `y`;",
      "  const a = ok ? `x ${n}` : '';",
    ]);
    expect(texts('      ? `да ${n}`')).toEqual(["      ? ''"]);
    expect(texts('      : `нет`,')).toEqual(["      : '',"]);
    expect(texts('  f(ok ? { a: 1 } : `y`);')).toEqual([
      "  f(ok ? { a: 1 } : '');",
    ]);
    expect(texts("  const a = ok ? '`' : `\\` ${x}`;")).toEqual([
      "  const a = ok ? '`' : '';",
    ]);
    expect(texts('  const a = x?.y ?? (ok ? `y` : z);')).toEqual([
      "  const a = x?.y ?? (ok ? '' : z);",
    ]);
  });

  test('разбор строки: `$` и `{` порознь, деление, экранирование в кавычках, `?.` и `??` не открывают тернарный', () => {
    const texts = (line: string) => by(line, 'ветка').map(({ text }) => text);
    expect(texts('  const a = ok ? `$5, a{` : c;')).toEqual([
      "  const a = ok ? '' : c;",
    ]);
    expect(texts('  const a = n/2 > 1 ? `y` : z;')).toEqual([
      "  const a = n/2 > 1 ? '' : z;",
    ]);
    expect(texts("  const a = ok ? 'it\\'s' : `x`;")).toEqual([
      "  const a = ok ? 'it\\'s' : '';",
    ]);
    expect(texts('  const o = { id: a?.b, key: `k` };')).toEqual([]);
    expect(texts('  const o = { id: a ?? b, key: `k` };')).toEqual([]);
  });

  test('`extends` в тексте шаблона — не условный тип; блочный комментарий — не код', () => {
    const texts = (line: string) => by(line, 'ветка').map(({ text }) => text);
    expect(texts('  const a = ok ? `extends ${x?.y}` : b;')).toEqual([
      "  const a = ok ? '' : b;",
    ]);
    expect(texts('  /* ok ? `x` : y */ f();')).toEqual([]);
    expect(texts('  f(); /* ok ? `x`')).toEqual([]);
    expect(texts('  const a = ok ? /* да */ `x` : b;')).toEqual([
      "  const a = ok ? /* да */ '' : b;",
    ]);
    expect(texts('  /*/ ok ? `x` */ f();')).toEqual([]);
    expect(texts('  f(/**/ ok ? `x` : y);')).toEqual([
      "  f(/**/ ok ? '' : y);",
    ]);
    expect(texts('  const a = n**2 > 1 ? `x` : y;')).toEqual([
      "  const a = n**2 > 1 ? '' : y;",
    ]);
  });

  test('`extends` гасит ветки только перед `?`', () => {
    expect(
      by('  const a = ok ? `x` : f(<T extends U>(b: T) => b);', 'ветка'),
    ).toHaveLength(1);
  });

  test('не ветка тернарного: поле объекта, `case`, тип, `?.`, `??`, вне тернарного, внутри строки, пустой', () => {
    for (const line of [
      '      key: `a ${b}`,',
      '  return { a: 1, key: `b` };',
      '  return ok ? { key: `b` } : none;',
      "  case 'a': return `x`;",
      '  const a: `u-${string}` = id;',
      '  of(a?: `u-${string}`): void;',
      '  type A<T> = T extends string ? `a` : `b`;',
      '  const a = x?.[`k`];',
      '  const a = x ?? `нет`;',
      '  x ??= `нет`;',
      '  const a = `x ${n}`;',
      '  const a = "ok ? `x` : y";',
      '  run(); // ok ? `x` : y',
      '  const a = ok ? `` : b;',
      '  `;',
    ]) {
      expect(by(line, 'ветка')).toEqual([]);
    }
  });

  test('повтор текста с прежним `→ пустая строка` — один мутант', () => {
    const texts = mutantsOf('  const a = ok ? `x` : b;').map(
      ({ text }) => text,
    );
    expect(texts.filter((t) => t === "  const a = ok ? '' : b;")).toHaveLength(
      1,
    );
  });
});
// biome-ignore-end lint/suspicious/noTemplateCurlyInString: тексты исходников

describe('описания, visible, пустой шаблон с тегом (D-184)', () => {
  /** Замены строковых литералов на пустые */
  const emptied = (line: string, file?: string) =>
    mutantsOf(line, file)
      .map(({ change }) => change)
      .filter((change) => /→ (''|``)$/.test(change));

  test.each([
    "v.description('Текст')",
    `v.description(\`Время \${x}\`)`,
    "  v.description( 'Текст' ),",
    "v.pipe(F.boolean('Да?'), v.description('Ответ'))",
    "F.uuid('задачи')",
    "v.optional(F.int('Номер'))",
    "F.timestamp('создан'), F.day('день'), F.string('имя'), F.expectedVersion('версия')",
  ])('описание не мутирует: %s', (line) => {
    expect(mutantsOf(line)).toEqual([]);
  });

  test.each([
    "F.picklist(['a', 'b'], 'Вид')",
    "v.optional(F.picklist(['a', 'b'], 'Вид'))",
  ])('у picklist мутируют варианты, не подпись: %s', (line) => {
    expect(emptied(line)).toEqual(["'a' → ''", "'b' → ''"]);
  });

  test('picklist с именованными вариантами; подпись — второй аргумент', () => {
    expect(mutantsOf("F.picklist(KINDS, 'Вид')")).toEqual([]);
    expect(mutantsOf("F.picklist(of(a, ')'), 'Вид')").length).toBeGreaterThan(
      0,
    );
    expect(emptied("F.picklist(of(a, ')'), 'Вид')")).toEqual(["')' → ''"]);
  });

  test('рядом с описанием прочие строки мутируют', () => {
    expect(emptied("F.string('Имя'), f('x')")).toEqual(["'x' → ''"]);
    expect(emptied("F.picklist(['a'], 'Вид'), f('x', 'y')")).toEqual([
      "'a' → ''",
      "'x' → ''",
      "'y' → ''",
    ]);
  });

  test.each([
    "G.string('x')",
    "description('x')",
    "xv.description('x')",
    "xF.uuid('x')",
    "a.F.uuid('x')",
    "F.other('x')",
  ])('не описание — мутирует: %s', (line) => {
    expect(emptied(line)).toEqual(["'x' → ''"]);
  });

  test.each([
    ['      visible: true,', 'a.uc.ts'],
    ['  visible: false, // почему', 'src/a.ar.ts'],
    ['  visible: true', 'a.module.ts'],
    ['const x = { visible: true };', 'a.process.ts'],
  ])('visible операции не мутирует: %s в %s', (line, file) => {
    expect(mutantsOf(line, file)).toEqual([]);
  });

  test.each(['a.events.ts', 'a.errors.ts', 'a.ts', 'uc.ts', undefined])(
    'visible там, где снимок его не печатает, мутирует: %s',
    (file) => {
      expect(mutantsOf('  visible: true,', file).map((m) => m.change)).toEqual([
        'true → false',
      ]);
    },
  );

  test('visible выражением и чужое поле — мутируют', () => {
    expect(
      mutantsOf('  visible: isOpen === true,', 'a.uc.ts').map((m) => m.change),
    ).toEqual(['=== → !==', 'true → false']);
    expect(mutantsOf('  visible: true && open,', 'a.uc.ts')[1]?.change).toBe(
      'true → false',
    );
    expect(mutantsOf('  invisible: true,', 'a.uc.ts')).toHaveLength(1);
  });

  test.each([
    ['String.raw`\\d+`', 'String.raw``', '`\\d+` → ``'],
    ['a.b`x`', 'a.b``', '`x` → ``'],
    ['const q = sql `x`;', 'const q = sql ``;', '`x` → ``'],
    ['const q = make()`x`;', 'const q = make()``;', '`x` → ``'],
    ['const q = a.return`x`;', 'const q = a.return``;', '`x` → ``'],
  ])('шаблон с тегом пустеет шаблоном: %s', (line, text, change) => {
    expect(mutantsOf(line)).toContainEqual({ text, change });
  });

  test.each([
    'return `x`;',
    'const t = typeof `x`;',
    'case `x`:',
    'const q = await `x`;',
    'const q = `x`;',
    "const q = of 'x';",
  ])('слово перед шаблоном — не тег: %s', (line) => {
    expect(emptied(line)).toHaveLength(1);
    expect(emptied(line)[0]).toEndWith("→ ''");
  });
});

describe('пути реэкспортов и импортов (D-184)', () => {
  test.each([
    "export * from './a';",
    "export * as n from './a';",
    "export*from './a';",
    "} from './a';",
    "  } from './a'",
    "export { a } from './a';",
  ])('путь не мутирует — у входа мутантов нет: %s', (line) => {
    expect(mutantsOf(line)).toEqual([]);
  });

  test("пустую строку не на что менять; не шаблон после имени — `''`", () => {
    expect(mutantsOf("f('', x)").map((m) => m.change)).not.toContain("'' → ''");
    expect(mutantsOf("const t = v as 'y';").map((m) => m.change)).toEqual([
      "'y' → ''",
    ]);
  });

  test('строка с `from` в коде — мутирует', () => {
    expect(mutantsOf("  return rows.from('a');")).not.toEqual([]);
    expect(mutantsOf("  } finally { from('a'); }")).not.toEqual([]);
  });
});

describe('relatedTests', () => {
  test('тест с тем же именем — первым, за ним тесты-разрезы рядом', () => {
    const files = [
      'src/a/x.ts',
      'src/a/x.monorepo.test.ts',
      'src/a/x.test.ts',
      'src/a/xy.test.ts',
      'src/b/x.test.ts',
    ];
    expect(relatedTests('src/a/x.ts', files)).toEqual([
      'src/a/x.test.ts',
      'src/a/x.monorepo.test.ts',
    ]);
  });

  test('`.tsx`, `.mts`: имя без расширения, тесты любого из них', () => {
    const files = ['a/Foo.tsx', 'a/Foo.test.tsx', 'a/b.mts', 'a/b.test.ts'];
    expect(relatedTests('a/Foo.tsx', files)).toEqual(['a/Foo.test.tsx']);
    expect(relatedTests('a/b.mts', files)).toEqual(['a/b.test.ts']);
  });
});
