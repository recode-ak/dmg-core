import { describe, expect, test } from 'bun:test';
import type { DocsSection } from '../../gen/project-config.types';
import { DocReport } from './doc-report';
import { DocsSettings } from './docs-settings';
import { MarkdownDoc } from './markdown-doc';
import { SheetHeader } from './sheet-header';

/** Текст документа из строк, с переводом строки в конце. */
const md = (...lines: string[]) => `${lines.join('\n')}\n`;

/** Нарушения DOC-14 строками «путь — суть» */
function check(files: Record<string, string>, section?: DocsSection): string[] {
  const docs = Object.entries(files).map(([p, t]) => new MarkdownDoc(p, t));
  const into = new DocReport();
  new SheetHeader(docs, DocsSettings.of(section)).report(into);
  return into.violations().map((v) => {
    expect(v.rule).toBe('DOC-14');
    return v.message;
  });
}

const MISSING =
  'у листа нет шапки: под заголовком — строка «**Назначение:** …» (у дополнения — «**Основа:**», у файла персоны — «**Кто:**») (docs-format.md § 13)';

describe('шапка есть — молчит', () => {
  test.each([
    ['«Назначение»', md('# Лист', '', '**Назначение:** что и когда читать.')],
    ['«Основа»', md('# Лист', '', '**Основа:** [лист](./base.md).')],
    ['«Кто»', md('# Анна', '', '**Кто:** куратор группы.')],
    [
      'front-matter специалиста',
      md('---', 'person: developer', '---', '# dev'),
    ],
    ['front-matter процесса', md('---', 'process: feature', '---', '# Фича')],
  ])('%s', (_name, text) => {
    expect(check({ 'docs/a.md': text })).toEqual([]);
  });

  test('строка шапки — не первая под заголовком, но до первого `##`', () => {
    expect(
      check({
        'docs/a.md': md('# Лист', '', 'Вводная.', '', '**Назначение:** что.'),
      }),
    ).toEqual([]);
  });
});

describe('шапки нет — нарушение у пути листа', () => {
  test('лист без строк шапки', () => {
    expect(check({ 'docs/a.md': md('# Лист', '', 'Текст.') })).toEqual([
      `docs/a.md — ${MISSING}`,
    ]);
  });

  test('«Назначение» только в блоке кода', () => {
    expect(
      check({
        'docs/a.md': md('# Лист', '', '```md', '**Назначение:** пример', '```'),
      }),
    ).toEqual([`docs/a.md — ${MISSING}`]);
  });

  test('«Назначение» после первого `##` или `###`', () => {
    expect(
      check({
        'docs/a.md': md('# Лист', '', '## Раздел', '', '**Назначение:** что.'),
        'docs/b.md': md('# Лист', '', '### Раздел', '', '**Назначение:** что.'),
      }),
    ).toEqual([`docs/a.md — ${MISSING}`, `docs/b.md — ${MISSING}`]);
  });

  test('front-matter без `person:` и `process:` шапку не заменяет', () => {
    expect(
      check({
        'docs/a.md': md('---', 'covers:', '  - src/a.ts', '---', '# Гайд'),
      }),
    ).toEqual([`docs/a.md — ${MISSING}`]);
  });

  test('строка не начинается с «Назначение»', () => {
    expect(
      check({ 'docs/a.md': md('# Лист', '', 'Лист. **Назначение:** что.') }),
    ).toEqual([`docs/a.md — ${MISSING}`]);
  });
});

describe('не лист — правило не касается', () => {
  test('вход, оглавление, реестр, журнал выпусков, генерируемое без шапки — молчит', () => {
    expect(
      check(
        {
          'llms.txt': md('# Пакет', '', '- [Лист](docs/a.md): когда'),
          'docs/index.md': md('# Раздел', '', '- [Лист](./a.md) — когда'),
          'docs/decisions.md': md('# Решения', '', '**Серия:** `D-<n>`'),
          'CHANGELOG.md': md('# Журнал', '', '## 0.1.0'),
          'docs/generated/m.md': md('# Модуль'),
        },
        { generated: ['docs/generated/'] },
      ),
    ).toEqual([]);
  });

  test('файл инструкций проекта AGENTS.md в корне без шапки — молчит; не в корне — лист', () => {
    expect(
      check({
        'AGENTS.md': md('**Первое действие** — прочитать вход.'),
        'docs/AGENTS.md': md('# Не файл инструкций', '', 'Текст.'),
      }),
    ).toEqual([`docs/AGENTS.md — ${MISSING}`]);
  });

  test('лист под docs.exempt — молчит', () => {
    expect(
      check(
        { 'docs/a.md': md('# Лист', '', 'Текст.') },
        { exempt: [{ path: 'docs/a.md', reason: 'проба' }] },
      ),
    ).toEqual([]);
  });
});
