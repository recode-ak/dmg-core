import type { DocReport } from './doc-report';
import type { MarkdownDoc } from './markdown-doc';

/** Путь в пакет `dmg-*`: имя пакета и путь в нём, без пробелов */
const PACKAGE_PATH_RE = /^node_modules\/(dmg-[a-z0-9-]+)\/(\S*)$/;
/** Шаблон, а не путь: `<имя>`, `*`, `{a,b}`, `…` */
const PATTERN_RE = /[<*{…]/;
/**
 * Хвост после пути: якорь `#…`, запрос `?…`, место `:строка[:колонка]` или
 * строки сдачи `:N-M`, `:N,M-K` (R-64); тире — дефис или `–`
 */
const TAIL_RE = /(?:[#?].*|:\d+:\d+|:\d+(?:[-–]\d+)?(?:,\d+(?:[-–]\d+)?)*)$/;

/**
 * Пути кодом в пакеты `dmg-*` (DOC-04): вставка кода
 * `` `node_modules/dmg-<имя>/<путь>` `` вне блоков кода существует. Свой
 * пакет (`ownName`) — путь от корня, установленный — в `node_modules`,
 * неустановленный не проверяется. Шаблоны, пути с `..` и реестры (история
 * называет снятое) не проверяются; хвост `#…`, `?…`, `:строка` (`:N:колонка`,
 * `:N-M`, `:N,M-K`) отбрасывается,
 * пробелы по краям вставки — тоже.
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
      for (const { text, line } of doc.codeSpans()) {
        const problem = this.problem(text);
        if (problem) into.add('DOC-04', doc.path, line, problem);
      }
    }
  }

  /** Путь без хвоста: якоря `#…`, запроса `?…`, строк `:N`, `:N-M`, `:N,M-K` */
  static path(text: string): string {
    return text.trim().replace(TAIL_RE, '');
  }

  /** Текст нарушения для вставки кода; путь есть или не проверяется — undefined */
  private problem(span: string): string | undefined {
    const path = PackagePaths.path(span);
    const match = PACKAGE_PATH_RE.exec(path);
    if (!match || PATTERN_RE.test(path)) return undefined;
    if (path.split('/').includes('..')) return undefined;
    const name = match[1] ?? '';
    const inner = match[2] ?? '';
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
