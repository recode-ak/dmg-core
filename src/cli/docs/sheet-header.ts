import { BaseCopies } from './base-copies';
import { DocKinds } from './doc-kinds';
import type { DocReport } from './doc-report';
import type { DocsSettings } from './docs-settings';
import type { MarkdownDoc } from './markdown-doc';
import { ProjectEntry } from './project-entry';

/** Строка шапки листа: назначение, персона; основу дополнения находит `BaseCopies.marker` */
const HEADER_LINE_RE = /^\*\*(?:Назначение|Кто):\*\*/;
/** Ключи front-matter, которые заменяют шапку: специалист, процесс */
const HEADER_KEYS = new Set(['person', 'process']);

/**
 * Шапка листа (DOC-14, `docs-format.md` § 13): документ вида «лист», не
 * закрытый `docs.exempt`, начинается front-matter с ключом `person:` или
 * `process:` или несёт в шапке (`MarkdownDoc.header()`) строку вне кода,
 * начинающуюся с `**Назначение:**`, `**Основа:**` или `**Кто:**`. Прочие виды
 * и файл инструкций проекта `AGENTS.md` в корне (его форма — DOC-13) правило
 * не касается.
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
      if (doc.path === ProjectEntry.file || this.settings.isExempt(doc.path))
        continue;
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
      doc.frontMatterKeys().some((key) => HEADER_KEYS.has(key)) ||
      BaseCopies.marker(doc) !== undefined ||
      doc.header().some(({ text, code }) => !code && HEADER_LINE_RE.test(text))
    );
  }
}
