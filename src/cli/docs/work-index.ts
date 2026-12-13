import { readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { DocReport } from './doc-report';
import type {
  DocLink,
  DocsTreeRead,
  WorkEntry,
  WorkIndexInput,
} from './docs.types';
import type { MarkdownDoc } from './markdown-doc';

const INDEX = 'work/index.md';
const ARCHIVE_INDEX = 'work/archive/index.md';
/** Каталоги записей: ссылка индекса в них ведёт на запись */
const RECORD_DIRS = ['work/works/', 'work/maps/', 'work/archive/'];
/** Разделы индекса, где строка называет идущую работу */
const LIVE = new Set(['В работе', 'Ждёт выпуска']);
const HEADING_RE = /^(#{1,2})\s+(.*?)\s*$/;
/** Имя записи работы: начинается датой `ГГГГ-ММ-ДД-` */
const DATED_RE = /^\d{4}-\d{2}-\d{2}-/;
const HOW_TO_NAME =
  'добавь строку со ссылкой в «В работе» или «Ждёт выпуска» либо перенеси';

/**
 * Индекс работ (DOC-12): каталог `work/works/*` и карта `work/maps/*.md`
 * названы ссылкой в разделах «В работе» или «Ждёт выпуска» `work/index.md`,
 * запись `work/archive/*` — в `work/archive/index.md`; запись работы — каталог
 * в `work/works/`. Ссылка индекса на несуществующую запись — нарушение, если
 * индекс вне дерева документов. Нет `work/index.md` — молчит.
 * @see src/cli/docs/work-index.test.ts
 */
export class WorkIndex {
  constructor(private readonly input: WorkIndexInput) {}

  /** Вход с диска: записи `work/` без скрытых, индексы — через `read` */
  static read(
    root: string,
    tree: DocsTreeRead,
    read: (path: string) => MarkdownDoc | undefined,
  ): WorkIndex {
    const entries = (dir: string): WorkEntry[] => {
      try {
        return readdirSync(join(root, dir), { withFileTypes: true })
          .filter((entry) => !entry.name.startsWith('.'))
          .map((entry) => ({ name: entry.name, dir: entry.isDirectory() }));
      } catch {
        return [];
      }
    };
    return new WorkIndex({
      index: read(INDEX),
      archiveIndex: read(ARCHIVE_INDEX),
      root: entries('work'),
      works: entries('work/works'),
      maps: entries('work/maps'),
      archive: entries('work/archive'),
      inTree: (path) => tree.docs.some((doc) => doc.path === path),
      exists: tree.exists,
    });
  }

  report(into: DocReport): void {
    const { index, archiveIndex } = this.input;
    if (!index) return;
    const live = this.liveLinks(index);
    const named = live.map((link) => this.resolve(INDEX, link));
    this.works(into, named);
    this.archive(into);
    this.dangling(into, INDEX, live);
    if (archiveIndex) this.dangling(into, ARCHIVE_INDEX, archiveIndex.links());
  }

  /** Записи `work/works/`, карты `work/maps/` и записи с датой в корне */
  private works(into: DocReport, named: readonly string[]): void {
    const { root, works, maps } = this.input;
    for (const { name } of root) {
      if (!DATED_RE.test(name)) continue;
      into.add(
        'DOC-12',
        `work/${name}`,
        undefined,
        'запись работы лежит в корне work/: перенеси в work/works/',
      );
    }
    for (const { name, dir } of works) {
      const path = `work/works/${name}`;
      if (!dir) {
        const stem = name.replace(/\.[^.]+$/, '');
        into.add(
          'DOC-12',
          path,
          undefined,
          `запись работы — каталог: перенеси в work/works/${stem}/work.md`,
        );
      } else if (!this.names(named, path)) {
        into.add(
          'DOC-12',
          path,
          undefined,
          `запись работы не названа в ${INDEX}: ${HOW_TO_NAME} запись в work/archive/`,
        );
      }
    }
    for (const { name, dir } of maps) {
      const path = `work/maps/${name}`;
      if (dir || !name.endsWith('.md') || this.names(named, path)) continue;
      into.add(
        'DOC-12',
        path,
        undefined,
        `карта треков не названа в ${INDEX}: ${HOW_TO_NAME} карту в work/archive/`,
      );
    }
  }

  /** Записи архива названы в индексе архива; нет индекса — одно нарушение */
  private archive(into: DocReport): void {
    const { archiveIndex } = this.input;
    const records = this.input.archive.filter(
      ({ name }) => name !== 'index.md',
    );
    if (!archiveIndex) {
      if (records.length === 0) return;
      into.add(
        'DOC-12',
        ARCHIVE_INDEX,
        undefined,
        `нет индекса архива, записей в архиве — ${records.length}: заведи файл со строкой на каждую запись`,
      );
      return;
    }
    const named = archiveIndex
      .links()
      .map((link) => this.resolve(ARCHIVE_INDEX, link));
    for (const { name } of records) {
      const path = `work/archive/${name}`;
      if (this.names(named, path)) continue;
      into.add(
        'DOC-12',
        path,
        undefined,
        `запись архива не названа в ${ARCHIVE_INDEX}: добавь строку со ссылкой`,
      );
    }
  }

  /** Ссылки индекса вне дерева документов в каталоги записей — на существующее */
  private dangling(
    into: DocReport,
    index: string,
    links: readonly DocLink[],
  ): void {
    if (this.input.inTree(index)) return;
    for (const link of links) {
      const path = this.resolve(index, link);
      if (!RECORD_DIRS.some((dir) => path.startsWith(dir))) continue;
      if (path === ARCHIVE_INDEX || this.input.exists(path)) continue;
      const shown = posix.relative(posix.dirname(index), path);
      into.add(
        'DOC-12',
        index,
        link.line,
        `ссылка ведёт на несуществующую запись ${shown}: поправь путь или убери строку`,
      );
    }
  }

  /** Ссылки разделов «В работе» и «Ждёт выпуска»: от заголовка `##` до следующего `#`–`##` */
  private liveLinks(index: MarkdownDoc): DocLink[] {
    const live = new Set<number>();
    let inside = false;
    for (const { text, line, code } of index.lines()) {
      const heading = code ? null : HEADING_RE.exec(text);
      if (heading) inside = heading[1] === '##' && LIVE.has(heading[2] ?? '');
      else if (inside) live.add(line);
    }
    return index.links().filter((link) => live.has(link.line));
  }

  /** Цель ссылки путём от корня, без `/` на конце */
  private resolve(index: string, link: DocLink): string {
    return posix
      .normalize(posix.join(posix.dirname(index), link.target))
      .replace(/\/$/, '');
  }

  /** Среди целей есть сама запись или путь внутри неё */
  private names(targets: readonly string[], record: string): boolean {
    return targets.some(
      (target) => target === record || target.startsWith(`${record}/`),
    );
  }
}
