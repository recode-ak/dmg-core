import { describe, expect, test } from 'bun:test';
import { BaseCopies } from './base-copies';
import { DocReport } from './doc-report';
import { MarkdownDoc } from './markdown-doc';

/** Текст документа из строк, с переводом строки в конце. */
const md = (...lines: string[]) => `${lines.join('\n')}\n`;

/** Основа: заголовок, абзац, пункт, таблица, блок кода. */
const BASE = md(
  '# Общий блок',
  '',
  '## Где искать',
  '',
  'Читай справочник перед работой.',
  '- **tech-lead** — решает форму.',
  '',
  '| Вопрос | Где ответ |',
  '|---|---|',
  '| правило | rules.md |',
  '',
  '```',
  'пример в основе',
  '```',
);

const BASE_PATH = 'node_modules/dmg-core/docs/product/people/common.md';

type Files = Record<string, string>;

/** Нарушения DOC-10 по документам дерева `docs` и файлам на диске `disk`. */
function check(docs: Files, disk: Files = { [BASE_PATH]: BASE }) {
  const tree = Object.entries(docs).map(
    ([path, text]) => new MarkdownDoc(path, text),
  );
  const read = (path: string) => {
    const text = disk[path];
    return text === undefined ? undefined : new MarkdownDoc(path, text);
  };
  const into = new DocReport();
  new BaseCopies(tree, read).report(into);
  return into.violations();
}

describe('дополнение с копией основы', () => {
  test('основа путём кодом — строка основы в дополнении даёт DOC-10 со строкой', () => {
    const [found, ...rest] = check({
      'docs/product/people/common.md': md(
        '# Общий блок — дополнение',
        '',
        `**Основа:** \`${BASE_PATH}\``,
        '',
        '## Дополнительно к «Где искать»',
        '',
        '  Читай справочник перед работой.  ',
      ),
    });
    expect(rest).toEqual([]);
    expect(found?.rule).toBe('DOC-10');
    expect(found?.message).toBe(
      `docs/product/people/common.md:7 — строка повторяет основу ${BASE_PATH}: оставь своё, основу — ссылкой на раздел (extending.md)`,
    );
  });

  test('основа ссылкой — путь от документа; каждая копия — своё нарушение', () => {
    const violations = check({
      'docs/product/people/common.md': md(
        '# Общий блок — дополнение',
        '',
        '**Основа:** [общий блок](../../../node_modules/dmg-core/docs/product/people/common.md)',
        '',
        '## Дополнительно к «Где искать»',
        '',
        '- **tech-lead** — решает форму.',
        '| правило | rules.md |',
      ),
    });
    expect(violations.map((v) => v.message.split(' — ')[0])).toEqual([
      'docs/product/people/common.md:7',
      'docs/product/people/common.md:8',
    ]);
    expect(violations[0]?.message).toContain(`основу ${BASE_PATH}:`);
  });

  test('своя строка, заголовок, разделитель таблицы, пустая, код — не нарушение', () => {
    expect(
      check({
        'docs/product/people/common.md': md(
          '# Общий блок',
          '',
          `**Основа:** \`${BASE_PATH}\``,
          '',
          '## Где искать',
          '',
          '| Вопрос | Своё |',
          '|---|---|',
          '| своё | своё.md |',
          '---',
          '',
          '```',
          'Читай справочник перед работой.',
          'пример в основе',
          '```',
          'Своё правило проекта.',
        ),
      }),
    ).toEqual([]);
  });

  test('строка из одной разметки (`|:-*_>`) — не нарушение', () => {
    const base = md('# Основа', '', '> ', '| :--- | ---: |', '***');
    expect(
      check(
        {
          'docs/a.md': md(
            '# Доп',
            '',
            '**Основа:** `node_modules/dmg-x/docs/a.md`',
            '> ',
            '| :--- | ---: |',
            '***',
          ),
        },
        { 'node_modules/dmg-x/docs/a.md': base },
      ),
    ).toEqual([]);
  });

  test('строка основы в блоке кода основы — не копия', () => {
    expect(
      check({
        'docs/a.md': md(
          '# Доп',
          '',
          `**Основа:** \`${BASE_PATH}\``,
          'пример в основе',
        ),
      }),
    ).toEqual([]);
  });

  test('«Основа» в блоке кода дополнения или ниже шапки — не дополнение', () => {
    expect(
      check({
        'docs/a.md': md(
          '# Лист',
          '',
          '```',
          `**Основа:** \`${BASE_PATH}\``,
          '```',
          '',
          '## Раздел',
          '',
          `**Основа:** \`${BASE_PATH}\``,
          'Читай справочник перед работой.',
        ),
      }),
    ).toEqual([]);
  });
  test('шапка таблицы с колонками основы — не нарушение, строка таблицы — нарушение', () => {
    const violations = check({
      'docs/a.md': md(
        '# Доп',
        '',
        `**Основа:** \`${BASE_PATH}\``,
        '',
        '| Вопрос | Где ответ |',
        '| :--- | --- |',
        '| правило | rules.md |',
      ),
    });
    expect(violations.map((v) => v.message.split(' — ')[0])).toEqual([
      'docs/a.md:7',
    ]);
  });
});

describe('цепочка основ', () => {
  test('строка «Основа» дополнения, совпавшая со строкой основы, — не копия', () => {
    const line = '**Основа:** `node_modules/dmg-core/docs/a.md`';
    expect(
      check(
        { 'docs/a.md': md('# Доп', '', line, 'Своё.') },
        {
          'node_modules/dmg-core/docs/a.md': md(
            '# Основа-дополнение',
            '',
            line,
          ),
        },
      ),
    ).toEqual([]);
  });
});

describe('основа не найдена', () => {
  test('путь основы не читается — файл молчит', () => {
    expect(
      check({
        'docs/a.md': md(
          '# Доп',
          '',
          '**Основа:** `node_modules/dmg-core/docs/нет.md`',
          'Читай справочник перед работой.',
        ),
        'docs/b.md': md(
          '# Доп',
          '',
          '**Основа:** [нет](../node_modules/dmg-core/docs/нет.md)',
          'Читай справочник перед работой.',
        ),
      }),
    ).toEqual([]);
  });

  test('строка «Основа» без ссылки и пути кодом `.md` — файл молчит', () => {
    expect(
      check({
        'docs/a.md': md(
          '# Доп',
          '',
          '**Основа:** общий блок ядра, `node_modules/dmg-core/docs/`',
          'Читай справочник перед работой.',
        ),
      }),
    ).toEqual([]);
  });
});
