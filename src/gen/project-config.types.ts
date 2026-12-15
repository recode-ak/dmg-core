import type { LaunchPart } from './launch-provider.types';
import type { GenLayoutSettings } from './layout';

/**
 * Место слоя поставщика в проекте: каталог (у слоя по модулям — шаблон
 * с `{m}`); `package` — имя пакета workspaces над каталогом на `/src`.
 */
export type LayerPlace = { readonly dir: string; readonly package?: string };

/** Бюджеты секции `docs`: строки по видам документа и знаки подписи (`docs-format.md` § 1, § 3) */
export type DocsLimits = {
  readonly entry: number;
  readonly index: number;
  readonly leaf: number;
  readonly caption: number;
};

/** Исключение из проверок вида: путь файла или каталога (с `/`) и причина */
export type DocsExempt = {
  readonly path: string;
  readonly reason: string;
};

/** Секция `docs`; нет поля — значение по умолчанию `DocsSettings` */
export type DocsSection = {
  readonly entries?: readonly string[];
  readonly exempt?: readonly DocsExempt[];
  readonly generated?: readonly string[];
  readonly limits?: Partial<DocsLimits>;
};

/**
 * Секция `graph`: файл приложения `GraphApp` от корня проекта — вход запросов,
 * `graph` и `docs gen` без аргумента и ARC-16 `arch:check` без
 * `ArchApp.graphEntry` (D-140)
 */
export type GraphSection = {
  readonly app: string;
};

/**
 * Секция `call` (`dmg-core call`): `app` — файл фабрики приложения от корня;
 * `live` — корни каталогов живых данных (от корня или абсолютные), не пуст:
 * вызов на них и внутри них — только с `--live`.
 */
export type CallSection = {
  readonly app: string;
  readonly live: readonly string[];
};

/** Свой лист продукта: имя листа каркаса контура и путь файла от корня проекта */
export type LaunchOwn = {
  readonly sheet: string;
  readonly path: string;
};

/**
 * Секция `launch` (`dmg-core launch`): `own` — листы каркаса контура, которые
 * у продукта лежат не по умолчанию; заготовка такого листа не создаётся;
 * `done` — метки частей: проект готов, продукт описан (`launch --done`).
 */
export type LaunchSection = {
  readonly own: readonly LaunchOwn[];
  readonly done?: readonly LaunchPart[];
};

/** Разобранные секции конфига проекта — поля `ProjectConfig` */
export type ProjectSections = {
  readonly providers: readonly string[];
  readonly layers: Readonly<Record<string, LayerPlace>>;
  readonly gen: GenLayoutSettings;
  readonly docs?: DocsSection;
  readonly graph?: GraphSection;
  readonly call?: CallSection;
  readonly launch?: LaunchSection;
};
