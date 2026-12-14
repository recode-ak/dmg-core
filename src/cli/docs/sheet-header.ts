import { DocKinds } from './doc-kinds';
import type { DocReport } from './doc-report';
import type { DocsSettings } from './docs-settings';
import type { MarkdownDoc } from './markdown-doc';

/** Строка шапки листа: назначение, основа дополнения, персона */
const HEADER_LINE_RE = /^\*\*(?:Назначение|Основа|Кто):\*\*/;

/**
 * Шапка листа (DOC-14, `docs-format.md` § 13): документ вида «лист», не
 * закрытый `docs.exempt`, начинается front-matter или несёт в шапке
 * (`MarkdownDoc.header()`) строку вне кода, начинающуюся с `**Назначение:**`,
 * `**Основа:**` или `**Кто:**`. Прочие виды правило не касается.
 * @see src/cli/docs/sheet-header.test.ts
 */
export class SheetHeader {
  constructor(
    private readonly docs: readonly MarkdownDoc[],
    private readonly settings: DocsSettings,
  ) {}

  report(into: DocReport): void {
    const kinds = new DocKinds(this.settings);
    for (const doc of this.docs) {
      if (this.settings.isExempt(doc.path)) continue;
      if (kinds.of(doc) !== 'leaf' || this.headed(doc)) continue;
      into.add(
        'DOC-14',
        doc.path,
        undefined,
        'у листа нет шапки: под заголовком — строка «**Назначение:** …» (у дополнения — «**Основа:**», у файла персоны — «**Кто:**») (docs-format.md § 13)',
      );
    }
  }

  private headed(doc: MarkdownDoc): boolean {
    return (
      doc.hasFrontMatter() ||
      doc.header().some(({ text, code }) => !code && HEADER_LINE_RE.test(text))
    );
  }
}
