import type { DocReport } from './doc-report';
import type { MarkdownDoc } from './markdown-doc';

/** Вставка кода в строке: содержимое между парными бэктиками */
const CODE_SPAN_RE = /(`+)([^`\n]+?)\1/g;
/** Путь в пакет `dmg-*`: имя пакета и путь в нём, без пробелов */
const PACKAGE_PATH_RE = /^node_modules\/(dmg-[a-z0-9-]+)\/(\S*)$/;
/** Шаблон, а не путь: `<имя>`, `*`, `{a,b}`, `…` */
const PATTERN_RE = /[<*{…]/;

/**
 * Пути кодом в пакеты `dmg-*` (DOC-04): вставка кода
 * `` `node_modules/dmg-<имя>/<путь>` `` вне блоков кода существует. Свой
 * пакет (`ownName`) — путь от корня, установленный — в `node_modules`,
 * неустановленный не проверяется. Шаблоны и реестры (история называет
 * снятое) не проверяются; якорь `#…` отбрасывается.
 * `exists` — как `DocsTreeRead.exists`: с `/` на конце — только каталог.
 * @see src/cli/docs/package-paths.test.ts
 */
export class PackagePaths {
  constructor(
    private readonly docs: readonly MarkdownDoc[],
    private readonly exists: (path: string) => boolean,
    private readonly ownName?: string,
  ) {}

  report(into: DocReport): void {
    for (const doc of this.docs) {
      if (doc.isRegistry()) continue;
      for (const { text, line, code } of doc.lines()) {
        if (code) continue;
        for (const span of text.matchAll(CODE_SPAN_RE)) {
          const problem = this.problem(span[2] ?? '');
          if (problem) into.add('DOC-04', doc.path, line, problem);
        }
      }
    }
  }

  /** Текст нарушения для вставки кода; путь есть или не проверяется — undefined */
  private problem(span: string): string | undefined {
    const match = PACKAGE_PATH_RE.exec(span);
    if (!match || PATTERN_RE.test(span)) return undefined;
    const name = match[1] ?? '';
    const inner = (match[2] ?? '').split('#')[0] ?? '';
    const path = span.split('#')[0] ?? span;
    if (name === this.ownName) {
      if (inner === '' || this.exists(inner)) return undefined;
      return `путь ${path} не существует в своём пакете ${name} (путь от корня): исправь путь или убери`;
    }
    if (!this.exists(`node_modules/${name}/`) || this.exists(path)) {
      return undefined;
    }
    return `путь ${path} не существует в установленном ${name}: исправь путь или убери`;
  }
}
