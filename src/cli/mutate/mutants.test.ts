import { describe, expect, test } from 'bun:test';
import { changedLines, mutantsOf, relatedTests } from './mutants';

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

describe('mutantsOf', () => {
  const texts = (line: string) => mutantsOf(line).map(({ text }) => text);

  test('сравнения и логика: каждая замена — отдельный мутант', () => {
    expect(texts('  if (a === b && c >= d) return;')).toEqual([
      '  if (a !== b && c >= d) return;',
      '  if (a === b && c > d) return;',
      '  if (a === b || c >= d) return;',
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
