import { DocLinks } from './doc-links';
import type { DocReport } from './doc-report';
import type { MarkdownDoc } from './markdown-doc';

/** Строка шапки, называющая основу дополнения (`extending.md`) */
const BASE_RE = /^\*\*Основа:\*\*/;
/** Основа путём кодом от корня: `` `node_modules/…/*.md` `` */
const BASE_CODE_RE = /`(node_modules\/[^`\s]+\.md)`/;
/** Разметка без своего текста: заголовок или строка только из `|:-*_>` */
const MARKUP_RE = /^(?:#{1,6}(?:\s|$)|[|:\-*_>\s]*$)/;
/** Разделитель таблицы: `|---|:--|`; строка над ним — шапка таблицы */
const TABLE_RULE_RE = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;

/**
 * Копия основы в дополнении (DOC-10, `extending.md`): документ дерева со
 * строкой `**Основа:**` в шапке — дополнение; его строка вне кода, не пустая
 * и не разметка, совпавшая после `trim` со строкой основы вне кода, —
 * нарушение. Основа — первая ссылка строки «Основа» (путь от документа) или
 * путь кодом `node_modules/…/*.md` (от корня); не читается — файл молчит:
 * путь основы проверяет DOC-04.
 * @see src/cli/docs/base-copies.test.ts
 */
export class BaseCopies {
  constructor(
    private readonly docs: readonly MarkdownDoc[],
    private readonly read: (path: string) => MarkdownDoc | undefined,
  ) {}

  report(into: DocReport): void {
    for (const doc of this.docs) {
      const marker = doc
        .header()
        .find(({ text, code }) => !code && BASE_RE.test(text));
      if (!marker) continue;
      const path = this.basePath(doc, marker.line, marker.text);
      const base = path === undefined ? undefined : this.read(path);
      if (!base) continue;
      const own = new Set(BaseCopies.content(base).map(({ text }) => text));
      for (const { text, line } of BaseCopies.content(doc)) {
        if (line === marker.line || !own.has(text)) continue;
        into.add(
          'DOC-10',
          doc.path,
          line,
          `строка повторяет основу ${base.path}: оставь своё, основу — ссылкой на раздел (extending.md)`,
        );
      }
    }
  }

  /** Путь основы от корня: первая ссылка строки или путь кодом */
  private basePath(
    doc: MarkdownDoc,
    line: number,
    text: string,
  ): string | undefined {
    const link = doc.links().find((found) => found.line === line);
    if (link) return DocLinks.resolve(doc.path, link.target);
    return BASE_CODE_RE.exec(text)?.[1];
  }

  /**
   * Строки со своим текстом: вне кода, после `trim`, без разметки и шапок
   * таблиц — таблица дополнения повторяет колонки основы.
   */
  private static content(
    doc: MarkdownDoc,
  ): { readonly text: string; readonly line: number }[] {
    const lines = doc
      .lines()
      .filter(({ code }) => !code)
      .map(({ text, line }) => ({ text: text.trim(), line }));
    return lines.filter(
      ({ text }, i) =>
        !MARKUP_RE.test(text) && !TABLE_RULE_RE.test(lines[i + 1]?.text ?? ''),
    );
  }
}
