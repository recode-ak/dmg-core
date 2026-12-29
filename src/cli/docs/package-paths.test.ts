import { describe, expect, test } from 'bun:test';
import { DocReport } from './doc-report';
import { MarkdownDoc } from './markdown-doc';
import { PackagePaths } from './package-paths';

/** Текст документа из строк, с переводом строки в конце. */
const md = (...lines: string[]) => `${lines.join('\n')}\n`;

/** Корень: свой пакет dmg-own (`docs/a.md`), установлен dmg-x (`docs/b.md`). */
const DISK = new Set([
  'docs/',
  'docs/a.md',
  'node_modules/dmg-x/',
  'node_modules/dmg-x/docs/',
  'node_modules/dmg-x/docs/b.md',
]);

/** Путь есть; с `/` на конце — только каталог (как `DocsTreeRead.exists`) */
const exists = (path: string) =>
  path.endsWith('/') ? DISK.has(path) : DISK.has(path) || DISK.has(`${path}/`);

/** Нарушения по документам `docs`; свой пакет — `dmg-own`. */
function check(docs: Record<string, string>, ownName?: string) {
  const into = new DocReport();
  new PackagePaths(
    Object.entries(docs).map(([path, text]) => new MarkdownDoc(path, text)),
    exists,
    ownName,
  ).report(into);
  return into.violations();
}

/** Места нарушений: «путь:строка». */
const places = (violations: ReturnType<typeof check>) =>
  violations.map((v) => `${v.rule} ${v.message.split(' — ')[0]}`);

describe('свой пакет — путь от корня', () => {
  test('путь есть — молчит, пути нет — DOC-04 со строкой', () => {
    const violations = check(
      {
        'docs/x.md': md(
          '# Лист',
          '',
          'Основа — `node_modules/dmg-own/docs/a.md`.',
          'И `node_modules/dmg-own/docs/нет.md` тоже.',
        ),
      },
      'dmg-own',
    );
    expect(places(violations)).toEqual(['DOC-04 docs/x.md:4']);
    expect(violations[0]?.message).toBe(
      'docs/x.md:4 — путь node_modules/dmg-own/docs/нет.md не существует в своём пакете dmg-own (путь от корня): исправь путь или убери',
    );
  });
});

describe('свой пакет — крайние случаи', () => {
  test('корень пакета `node_modules/dmg-own/` и якорь — молчат, хвост отброшен в тексте', () => {
    const violations = check(
      {
        'docs/x.md': md(
          '`node_modules/dmg-own/`, `node_modules/dmg-own/docs/a.md#раздел`',
          '`node_modules/dmg-own/docs/нет.md#раздел`',
        ),
      },
      'dmg-own',
    );
    expect(places(violations)).toEqual(['DOC-04 docs/x.md:2']);
    expect(violations[0]?.message).toContain(
      'путь node_modules/dmg-own/docs/нет.md не',
    );
  });
});

describe('установленный пакет', () => {
  test('путь есть — молчит; нет — DOC-04; каталог с `/` — только каталог', () => {
    const violations = check({
      'docs/x.md': md(
        '# Лист',
        '',
        '- `node_modules/dmg-x/docs/b.md`',
        '- `node_modules/dmg-x/docs/c.md`',
        '- `node_modules/dmg-x/docs/`',
        '- `node_modules/dmg-x/docs/b.md/`',
        '- [b](./b.md) и `node_modules/dmg-x/docs/b.md#якорь`',
      ),
    });
    expect(places(violations)).toEqual([
      'DOC-04 docs/x.md:4',
      'DOC-04 docs/x.md:6',
    ]);
    expect(violations[0]?.message).toBe(
      'docs/x.md:4 — путь node_modules/dmg-x/docs/c.md не существует в установленном dmg-x: исправь путь или убери',
    );
  });

  test('хвост `:строка`, `:строка:колонка`, `?…` отбрасывается; пробелы вставки `` `` срезаются', () => {
    const violations = check({
      'docs/x.md': md(
        '`node_modules/dmg-x/docs/b.md:12`, `node_modules/dmg-x/docs/b.md:12:3`',
        '`node_modules/dmg-x/docs/b.md?raw`, `` node_modules/dmg-x/docs/b.md ``',
        '`` node_modules/dmg-x/docs/нет.md ``',
      ),
    });
    expect(places(violations)).toEqual(['DOC-04 docs/x.md:3']);
  });

  test('хвост строк сдачи `:N-M`, `:N,M-K` отбрасывается; путь без хвоста проверяется (R-64)', () => {
    const violations = check({
      'docs/x.md': md(
        '`node_modules/dmg-x/docs/b.md:60-67`, `node_modules/dmg-x/docs/b.md:9,27-33`',
        '`node_modules/dmg-x/docs/b.md:9,27-33,40`, `node_modules/dmg-x/docs/b.md:43–68`',
        '`node_modules/dmg-x/docs/нет.md:9,27-33`',
        '`node_modules/dmg-x/docs/b.md:9,`, `node_modules/dmg-x/docs/b.md:9-`',
      ),
    });
    expect(violations.map((v) => v.message)).toEqual([
      'docs/x.md:3 — путь node_modules/dmg-x/docs/нет.md не существует в установленном dmg-x: исправь путь или убери',
      'docs/x.md:4 — путь node_modules/dmg-x/docs/b.md:9, не существует в установленном dmg-x: исправь путь или убери',
      'docs/x.md:4 — путь node_modules/dmg-x/docs/b.md:9- не существует в установленном dmg-x: исправь путь или убери',
    ]);
  });

  test('путь с `..` — не проверяется', () => {
    expect(
      check({ 'docs/x.md': md('`node_modules/dmg-x/../dmg-x/нет.md`') }),
    ).toEqual([]);
  });

  test('неустановленный пакет — не проверяется', () => {
    expect(
      check({ 'docs/x.md': md('`node_modules/dmg-ui/docs/нет.md`') }),
    ).toEqual([]);
  });
});

describe('что не проверяется', () => {
  test('шаблон, блок кода, реестр, не путь dmg-*', () => {
    expect(
      check({
        'docs/x.md': md(
          '# Лист',
          '',
          '`node_modules/dmg-x/docs/<имя>.md`, `node_modules/dmg-x/*.md`',
          '`node_modules/dmg-x/{a,b}.md`, `node_modules/dmg-x/docs/…`',
          '`node_modules/other/нет.md`, `node_modules/dmg-x/нет.md и текст`',
          '```',
          'node_modules/dmg-x/нет.md `node_modules/dmg-x/нет.md`',
          '```',
        ),
        'docs/decisions.md': md(
          '# Решения',
          '',
          '**Серия:** `D-<n>`',
          '',
          '### D-1. Снято',
          '',
          'Был `node_modules/dmg-x/нет.md`.',
        ),
      }),
    ).toEqual([]);
  });
});
