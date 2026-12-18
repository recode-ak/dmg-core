import { readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { DocLinks } from './doc-links';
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
/** Каталоги корня `work/`: записи, карты, архив */
const ROOT_DIRS = new Set(['works', 'maps', 'archive']);
/** Файлы корня `work/`: индекс, наблюдения, очередь */
const ROOT_FILES = new Set(['index.md', 'observations.md', 'queue.md']);
/** Имя записи работы: начинается датой `ГГГГ-ММ-ДД-` */
const DATED_RE = /^\d{4}-\d{2}-\d{2}-/;
const HOW_TO_NAME =
  'добавь строку со ссылкой в «В работе» или «Ждёт выпуска» либо перенеси';

/**
 * Индекс работ (DOC-12): каталог `work/works/*` и карта `work/maps/*.md`
 * названы ссылкой в разделах «В работе» или «Ждёт выпуска» `work/index.md`,
 * запись `work/archive/*` — в `work/archive/index.md`; запись работы — каталог
 * в `work/works/`; в корне `work/` — только каталоги `ROOT_DIRS` и файлы
 * `ROOT_FILES`, в `work/maps/` — только файлы `.md`. Ссылка индекса на
 * несуществующую запись — нарушение, если индекс вне дерева документов. Нет
 * `work/index.md` — молчит.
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
    const live = sectionLinks(index, LIVE);
    const named = live.map((link) => this.resolve(INDEX, link));
    this.works(into, named);
    this.archive(into);
    this.dangling(into, INDEX, live);
    if (archiveIndex) this.dangling(into, ARCHIVE_INDEX, archiveIndex.links());
  }

  /** Записи `work/works/`, карты `work/maps/` и состав корня `work/` */
  private works(into: DocReport, named: readonly string[]): void {
    const { works, maps } = this.input;
    this.root(into);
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
      if (dir || !name.endsWith('.md')) {
        into.add(
          'DOC-12',
          path,
          undefined,
          'в work/maps/ — только карты .md: перенеси в каталог записи работы',
        );
        continue;
      }
      if (this.names(named, path)) continue;
      into.add(
        'DOC-12',
        path,
        undefined,
        `карта треков не названа в ${INDEX}: ${HOW_TO_NAME} карту в work/archive/`,
      );
    }
  }

  /** Корень `work/`: запись с датой — не на месте, прочее вне известного — постороннее */
  private root(into: DocReport): void {
    for (const { name, dir } of this.input.root) {
      const path = `work/${name}`;
      if (DATED_RE.test(name)) {
        const stem = name.replace(/\.[^.]+$/, '');
        const target = dir ? 'work/works/' : `work/works/${stem}/work.md`;
        into.add(
          'DOC-12',
          path,
          undefined,
          `запись работы лежит в корне work/: перенеси в ${target}`,
        );
      } else if (dir && !ROOT_DIRS.has(name)) {
        into.add(
          'DOC-12',
          path,
          undefined,
          `запись работы без даты лежит в корне work/: перенеси в work/works/<дата>-${name}/`,
        );
      } else if (!dir && !ROOT_FILES.has(name)) {
        into.add(
          'DOC-12',
          path,
          undefined,
          'в корне work/ — только индекс, наблюдения и очередь: перенеси в каталог записи работы',
        );
      }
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
      if (this.input.exists(path)) continue;
      const shown = posix.relative(posix.dirname(index), path);
      into.add(
        'DOC-12',
        index,
        link.line,
        `пути ${shown} нет: поправь ссылку или убери строку`,
      );
    }
  }

  /** Цель ссылки путём от корня, без `/` на конце */
  private resolve(index: string, link: DocLink): string {
    return DocLinks.resolve(index, link.target).replace(/\/$/, '');
  }

  /** Среди целей есть сама запись или путь внутри неё */
  private names(targets: readonly string[], record: string): boolean {
    return targets.some(
      (target) => target === record || target.startsWith(`${record}/`),
    );
  }
}

/** Ссылки разделов `names` индекса: от заголовка `##` до следующего `#`–`##` */
export function sectionLinks(
  index: MarkdownDoc,
  names: ReadonlySet<string>,
): DocLink[] {
  const sections = index.headings().filter(({ level }) => level <= 2);
  return index.links().filter((link) => {
    const section = sections.findLast(({ line }) => line < link.line);
    return section?.level === 2 && names.has(section.text);
  });
}
