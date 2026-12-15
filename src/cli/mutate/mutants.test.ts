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

  test('подпись и данные не мутируют: значение поля объекта, строка-элемент таблицы, лексема в массиве', () => {
    expect(texts("  { find: /x/g, to: '!==', change: '=== → !==' },")).toEqual(
      [],
    );
    expect(texts("  '  dmg-core mutate [--base <ref>]',")).toEqual([]);
    expect(texts('  `| Дата | Коммит |`,')).toEqual([]);
    expect(texts("  run(['git', 'rev-parse', 'HEAD']);")).toEqual(['  ;']);
  });

  test('ветвление и сообщения мутируют: сравнение, тернарный, аргумент-фраза', () => {
    expect(texts("  return kind === 'a' ? x : 'нет';")).toEqual([
      "  return kind !== 'a' ? x : 'нет';",
      "  return kind === '' ? x : 'нет';",
      "  return kind === 'a' ? x : '';",
    ]);
    expect(texts("  fail('gen — объект');")).toEqual(["  fail('');", '  ;']);
  });

  test('строка-лексема аргументом вызова не мутирует: её тип сужен', () => {
    expect(texts("  const t = readFileSync(path, 'utf8');")).toEqual([]);
  });

  test('комментарии, импорты и пустые строки — без мутантов', () => {
    expect(texts('  // if (a === b)')).toEqual([]);
    expect(texts('   * x === y')).toEqual([]);
    expect(texts("import { a } from './a';")).toEqual([]);
    expect(texts('')).toEqual([]);
  });

  test('у мутанта — что заменено', () => {
    expect(mutantsOf('if (a === b) {')[0]).toEqual({
      text: 'if (a !== b) {',
      change: '=== → !==',
    });
  });
});

describe('relatedTests', () => {
  test('тест с тем же именем и тесты-разрезы рядом', () => {
    const files = [
      'src/a/x.ts',
      'src/a/x.test.ts',
      'src/a/x.monorepo.test.ts',
      'src/a/xy.test.ts',
      'src/b/x.test.ts',
    ];
    expect(relatedTests('src/a/x.ts', files)).toEqual([
      'src/a/x.test.ts',
      'src/a/x.monorepo.test.ts',
    ]);
  });
});
