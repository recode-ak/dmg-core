import type { DocsLimits } from '../../gen/project-config.types';
import type { DocRegistry } from './doc-registry';
import type { DocReport } from './doc-report';
import type { MarkdownDoc } from './markdown-doc';

/** Вид документа в дереве: от него зависят бюджет и подпись (`docs-format.md` § 1) */
export type DocKind =
  | 'generated'
  | 'entry'
  | 'journal'
  | 'registry'
  | 'index'
  | 'leaf';

/** Строка тела документа: текст, номер строки файла (с 1), в блоке кода ли (границы блока — тоже) */
export type DocLine = {
  readonly text: string;
  readonly line: number;
  readonly code: boolean;
};

/** Заголовок вне кода: уровень (число `#`), текст без закрывающих `#`, строка файла */
export type DocHeading = {
  readonly level: number;
  readonly text: string;
  readonly line: number;
};

/** Вставка кода в бэктиках вне блоков кода: содержимое и строка файла */
export type DocCodeSpan = {
  readonly text: string;
  readonly line: number;
};

/** Ссылка `[текст](href)` вне кода: цель без якоря, якорь, номер строки файла (с 1) */
export type DocLink = {
  readonly href: string;
  readonly target: string;
  readonly anchor?: string;
  readonly line: number;
};

/** Пункт списка, начинающийся ссылкой; `caption` — подпись после разделителя, нет — undefined */
export type DocListItem = {
  readonly line: number;
  readonly links: readonly DocLink[];
  readonly caption?: string;
};

/** Умолчания секции `docs`: вход и бюджеты */
export type DocsDefaults = {
  readonly entries: readonly string[];
  readonly limits: DocsLimits;
};

/** Результат обхода дерева: документы обхода, прочитанное ради якорей, существование целей */
export type DocsTreeRead = {
  /** Документы обхода, в порядке обхода в ширину от входов */
  readonly docs: readonly MarkdownDoc[];
  /** `.md` вне обхода (`node_modules`, генерируемое), читаются только ради якорей; ключ — путь от корня */
  readonly targets: ReadonlyMap<string, MarkdownDoc>;
  /** Существует ли путь от корня: цель ссылки или путь `exempt`; с `/` на конце — только каталог */
  readonly exists: (path: string) => boolean;
  /** Входы, которых нет на диске */
  readonly missingEntries: readonly string[];
};

/** Состав поставки: пути файлов от корня пакета или причина, по которой его не собрать */
export type Shipment =
  | { readonly files: readonly string[] }
  | { readonly error: string };

/** Свой пакет по корневому `package.json`: `name` и есть ли поле `files` */
export type OwnPackage = {
  readonly name: string | undefined;
  readonly files: boolean;
};

/** Часть общего отчёта `docs --check`: добавляет свои нарушения в отчёт */
export type DocReportPart = {
  report(into: DocReport): void;
};

/** Запись каталога `work/`: имя и каталог ли она */
export type WorkEntry = {
  readonly name: string;
  readonly dir: boolean;
};

/** Запись работы «В работе» для DOC-16: задачи, журнал и брифы фаз */
export type HandoverWork = {
  /** Каталог записи от корня: `work/works/<имя>` */
  readonly dir: string;
  /** `tasks.md`; нет — работа не проверяется (малая работа) */
  readonly tasks: MarkdownDoc | undefined;
  readonly journal: MarkdownDoc | undefined;
  /** Файлы `briefs/*.md` записи, путь от корня */
  readonly briefs: readonly MarkdownDoc[];
};

/** Вход проверки индекса работ (DOC-12): два индекса и записи каталогов `work/` без скрытых */
export type WorkIndexInput = {
  /** `work/index.md`; нет — проверка молчит */
  readonly index: MarkdownDoc | undefined;
  /** `work/archive/index.md` */
  readonly archiveIndex: MarkdownDoc | undefined;
  readonly root: readonly WorkEntry[];
  readonly works: readonly WorkEntry[];
  readonly maps: readonly WorkEntry[];
  readonly archive: readonly WorkEntry[];
  /** Индекс входит в дерево документов: его висячую ссылку держит DOC-04 */
  readonly inTree: (path: string) => boolean;
  /** Существует ли путь от корня, как `DocsTreeRead.exists` */
  readonly exists: (path: string) => boolean;
};

/** Вход проверки ближайшей основы (DOC-10) */
export type NearestBaseInput = {
  /** Документы дерева проекта */
  readonly docs: readonly MarkdownDoc[];
  /** Поставщики `providers` из `.dmg/config.json` */
  readonly providers: readonly string[];
  /** Существует ли путь от корня, как `DocsTreeRead.exists` */
  readonly exists: (path: string) => boolean;
  /** Документ по пути от корня; не читается — undefined */
  readonly read: (path: string) => MarkdownDoc | undefined;
};

/** Вход проверки входа проекта (DOC-13) */
export type ProjectEntryInput = {
  /** Файл инструкций проекта `AGENTS.md`; нет — проверка молчит */
  readonly agents: MarkdownDoc | undefined;
  /** Корень — репозиторий самого ядра: лист входа свой, не в `node_modules` */
  readonly core: boolean;
  /** Существует ли путь от корня, как `DocsTreeRead.exists` */
  readonly exists: (path: string) => boolean;
};

/** Упоминание ID в тексте: написание, префикс серии, номер числом, позиция в тексте */
export type IdMention = {
  readonly id: string;
  readonly prefix: string;
  readonly number: number;
  readonly index: number;
};

/** Запись реестра: заголовок `###` или строка таблицы `ID` */
export type DocRecord = {
  /** Написание ID в записи (`D-01`) */
  readonly id: string;
  readonly prefix: string;
  readonly number: number;
  /** Заголовок: суть после ID у `heading`, сама строка у `row` */
  readonly title: string;
  /** Текст при выдаче: заголовок и тело без хвостовых `---` и пустых строк; шапка, разделитель и строка таблицы */
  readonly text: string;
  readonly path: string;
  /** Номер строки файла (с 1): заголовок или строка таблицы */
  readonly line: number;
  readonly form: 'heading' | 'row';
};

/** Архив реестра: диапазон владельца серии или серия у держателя чужих записей */
export type DocArchive =
  | {
      readonly kind: 'range';
      readonly prefix: string;
      readonly from: number;
      readonly to: number;
    }
  | { readonly kind: 'series'; readonly prefix: string };

/** Откуда реестр: проект, ядро или поставщик; `root` — каталог источника */
export type DocSource = {
  readonly name: string;
  readonly root: string;
  readonly project: boolean;
};

/** Реестры одного источника */
export type DocSourceRegistries = {
  readonly source: DocSource;
  readonly registries: readonly DocRegistry[];
};

/** Запись с источником */
export type DocFound = {
  readonly source: DocSource;
  readonly record: DocRecord;
};

/** Итог разрешения ID: запись, закрыта, архив, нет записи, серия не объявлена */
export type DocResolution =
  | { readonly status: 'record'; readonly found: readonly DocFound[] }
  | {
      readonly status: 'closed' | 'archive' | 'missing' | 'undeclared';
    };

/** Откуда брать реестры: корень проекта и ядра, поставщики из конфига, документы проекта */
export type DocsLibraryInput = {
  readonly root: string;
  readonly coreRoot: string;
  readonly providers: readonly string[];
  readonly project: readonly MarkdownDoc[];
};

/**
 * Расхождение дерева состояния с пересборкой: вид и путь от каталога дерева;
 * `reprinted` — на изменённой странице сменился отпечаток вложенных полей
 */
export type GeneratedDiff = {
  readonly kind: 'изменён' | 'нет файла' | 'лишний файл' | 'чужой файл';
  readonly path: string;
  readonly reprinted?: true;
};

/** Итог записи дерева состояния: записано и удалено файлов */
export type GeneratedWrite = {
  readonly written: number;
  readonly removed: number;
};
