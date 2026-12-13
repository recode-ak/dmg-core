import type { DocKind } from './docs.types';
import type { DocsSettings } from './docs-settings';
import type { MarkdownDoc } from './markdown-doc';

/** Имя файла журнала выпусков */
const JOURNAL = 'CHANGELOG.md';

/**
 * Вид документа по таблице `docs-format.md` § 1: первый подходящий признак —
 * генерируемое, вход, журнал выпусков (`CHANGELOG.md`), реестр, оглавление,
 * лист.
 * @see src/cli/docs/doc-kinds.test.ts
 */
export class DocKinds {
  constructor(private readonly settings: DocsSettings) {}

  of(doc: MarkdownDoc): DocKind {
    const { path } = doc;
    if (this.settings.isGenerated(path)) return 'generated';
    if (this.settings.entries.includes(path)) return 'entry';
    if (path === JOURNAL || path.endsWith(`/${JOURNAL}`)) return 'journal';
    if (doc.isRegistry()) return 'registry';
    if (path === 'index.md' || path.endsWith('/index.md')) return 'index';
    return 'leaf';
  }
}
